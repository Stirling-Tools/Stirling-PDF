package stirling.software.proprietary.audit;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.util.Map;

import org.apache.commons.lang3.StringUtils;
import org.slf4j.MDC;

import jakarta.annotation.Priority;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.ws.rs.HttpMethod;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.HttpEndpoint;
import stirling.software.common.web.RequestContextHolder;
import stirling.software.common.web.ServletRequestAttributes;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.service.AuditService;

/**
 * Aspect for automatically auditing controller methods with web mappings (GetMapping, PostMapping,
 * etc.)
 */
@HttpEndpoint
@Interceptor
// outermost: runs before AutoJobInterceptor to populate MDC
@Priority(Interceptor.Priority.APPLICATION)
@Slf4j
@RequiredArgsConstructor
public class ControllerAuditAspect {

    private final AuditService auditService;
    private final AuditConfigurationProperties auditConfig;

    @AroundInvoke
    public Object auditEndpoint(InvocationContext joinPoint) throws Exception {
        String httpMethod = httpMethodOf(joinPoint.getMethod());
        if (httpMethod == null) {
            return joinPoint.proceed();
        }
        return auditController(joinPoint, httpMethod);
    }

    private static String httpMethodOf(Method method) {
        for (Annotation a : method.getAnnotations()) {
            HttpMethod hm = a.annotationType().getAnnotation(HttpMethod.class);
            if (hm != null) {
                return hm.value();
            }
        }
        return method.isAnnotationPresent(AutoJobPostMapping.class) ? "POST" : null;
    }

    private Object auditController(InvocationContext joinPoint, String httpMethod)
            throws Exception {
        Method method = joinPoint.getMethod();

        // Resolve the event type up front so the enterprise gate can be type-aware: document
        // processing events (the Documents tab's data source) are audited without an Enterprise
        // license, while the rest of the audit log stays Enterprise-only. resolveEventType is cheap
        // (annotation / class / path checks), so it's safe on the pre-record fast path.
        Audited auditedAnnotation = method.getAnnotation(Audited.class);
        String path = getRequestPath(method, httpMethod);
        AuditEventType eventType =
                auditService.resolveEventType(
                        method,
                        joinPoint.getTarget().getClass(),
                        path,
                        httpMethod,
                        auditedAnnotation);

        // Fast path: skip all data collection when this event won't be recorded.
        if (!auditService.shouldAudit(eventType, method, auditConfig)) {
            return joinPoint.proceed();
        }

        AuditLevel level = auditConfig.getAuditLevel();
        // If @Audited annotation is present, respect its level setting
        if (auditedAnnotation != null) {
            // Use the level from annotation if it's stricter than global level
            level = auditedAnnotation.level();
        }

        // Skip static GET resources
        if ("GET".equals(httpMethod)) {
            HttpServletRequest maybe = auditService.getCurrentRequest();
            if (maybe != null && auditService.isStaticResourceRequest(maybe)) {
                return joinPoint.proceed();
            }
            // Skip polling calls at STANDARD level (exclude from audit log noise)
            if (maybe != null
                    && auditService.isPollingCall(maybe)
                    && auditConfig.getAuditLevel() == AuditLevel.STANDARD) {
                return joinPoint.proceed();
            }
        }

        ServletRequestAttributes attrs =
                (ServletRequestAttributes) RequestContextHolder.getRequestAttributes();
        HttpServletRequest req = attrs != null ? attrs.getRequest() : null;
        HttpServletResponse resp = attrs != null ? attrs.getResponse() : null;

        String previousPrincipal = MDC.get("auditPrincipal");
        String previousOrigin = MDC.get("auditOrigin");
        String previousSource = MDC.get("auditSource");
        String previousIp = MDC.get("auditIp");

        try {
            String capturedPrincipal = previousPrincipal;
            if (capturedPrincipal == null) {
                capturedPrincipal = auditService.captureCurrentPrincipal();
                MDC.put("auditPrincipal", capturedPrincipal);
            }

            String capturedOrigin = previousOrigin;
            if (capturedOrigin == null) {
                capturedOrigin = auditService.captureCurrentOrigin();
                MDC.put("auditOrigin", capturedOrigin);
            }

            String capturedIp = previousIp;
            if (capturedIp == null && req != null) {
                capturedIp = auditService.extractClientIp(req);
                if (capturedIp != null) {
                    MDC.put("auditIp", capturedIp);
                }
            }

            // Avoid duplicate events for controller methods explicitly annotated with @Audited.
            // @Audited methods are audited by AuditAspect.
            if (auditedAnnotation != null) {
                return joinPoint.proceed();
            }

            // Stamp the free-UI source only for non-@Audited controller traffic — an actual
            // tool / UI action. @Audited events (login, settings) return above without a source,
            // so they never count as an "active editor" or a free UI run. The finally block
            // restores auditSource, so a pooled thread can't leak a stale "WEB" into them.
            if (previousSource == null) {
                MDC.put("auditSource", auditService.captureCurrentSource());
            }

            long start = System.currentTimeMillis();

            // Use auditService to create the base audit data
            Map<String, Object> data = auditService.createBaseAuditData(joinPoint, level);

            // Add HTTP-specific information
            auditService.addHttpData(data, httpMethod, path, level);

            // Add file information if present
            auditService.addFileData(data, joinPoint, level);

            // Add method arguments if at VERBOSE level
            if (level.includes(AuditLevel.VERBOSE)) {
                auditService.addMethodArguments(data, joinPoint, level);
            }

            Object result = null;
            try {
                result = joinPoint.proceed();
                data.put("outcome", "success");
            } catch (Throwable ex) {
                data.put("outcome", "failure");
                data.put("errorType", ex.getClass().getSimpleName());
                data.put("errorMessage", ex.getMessage());
                throw ex;
            } finally {
                // Handle timing directly for HTTP requests
                if (level.includes(AuditLevel.STANDARD)) {
                    data.put("latencyMs", System.currentTimeMillis() - start);
                    if (resp != null) data.put("statusCode", resp.getStatus());
                }

                // Call auditService but with isHttpRequest=true to skip additional timing
                auditService.addTimingData(data, start, resp, level, true);

                // Merge controller-set policy context + the internal-automation marker (set after
                // the body ran, so it must happen here rather than with the pre-proceed HTTP data).
                auditService.addAutomationContext(data, req);

                // Add result only if operation result capture is explicitly enabled
                // Skip result for UI_DATA events to avoid storing large response bodies
                if (auditService.shouldCaptureOperationResults()
                        && result != null
                        && eventType != AuditEventType.UI_DATA) {
                    // Use safe string conversion with size limiting
                    data.put("result", auditService.safeToString(result, 1000));
                }

                // Check if we should use string type instead (for backward compatibility)
                if (auditedAnnotation != null) {
                    String typeString = auditedAnnotation.typeString();
                    if (eventType == AuditEventType.HTTP_REQUEST
                            && StringUtils.isNotEmpty(typeString)) {
                        auditService.audit(
                                capturedPrincipal,
                                capturedOrigin,
                                capturedIp,
                                typeString,
                                data,
                                level);
                    } else {
                        // Use the enum type with early-captured values
                        auditService.audit(
                                capturedPrincipal,
                                capturedOrigin,
                                capturedIp,
                                eventType,
                                data,
                                level);
                    }
                } else {
                    // Use the enum type with early-captured values
                    auditService.audit(
                            capturedPrincipal, capturedOrigin, capturedIp, eventType, data, level);
                }
            }

            return result;
        } finally {
            restoreMdcValue("auditPrincipal", previousPrincipal);
            restoreMdcValue("auditOrigin", previousOrigin);
            restoreMdcValue("auditSource", previousSource);
            restoreMdcValue("auditIp", previousIp);
        }
    }

    // Using AuditUtils.determineAuditEventType instead

    private String getRequestPath(Method method, String httpMethod) {
        // Prefer actual request URI over annotation patterns (which may contain regex)
        ServletRequestAttributes attrs =
                (ServletRequestAttributes) RequestContextHolder.getRequestAttributes();
        if (attrs != null) {
            HttpServletRequest request = attrs.getRequest();
            if (request != null) {
                return request.getRequestURI();
            }
        }

        // Fallback: reconstruct from @Path annotations when not in web context
        Path classPath = method.getDeclaringClass().getAnnotation(Path.class);
        Path methodPath = method.getAnnotation(Path.class);
        String base = classPath != null ? classPath.value() : "";
        String mp = methodPath != null ? methodPath.value() : "";
        return base + mp;
    }

    private void restoreMdcValue(String key, String previousValue) {
        if (previousValue != null) {
            MDC.put(key, previousValue);
        } else {
            MDC.remove(key);
        }
    }

    // Using AuditUtils.getCurrentRequest instead
}
