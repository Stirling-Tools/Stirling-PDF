package stirling.software.proprietary.audit;

import java.lang.reflect.Method;
import java.net.URI;
import java.util.Map;

import org.apache.commons.lang3.StringUtils;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.aspectj.lang.reflect.MethodSignature;
import org.slf4j.MDC;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.service.AuditService;

/** Aspect for processing {@link Audited} annotations. */
@Aspect
@Component
@Slf4j
@RequiredArgsConstructor
@org.springframework.core.annotation.Order(
        10) // Lower precedence (higher number) - executes after AutoJobAspect
public class AuditAspect {

    private static final String SYSTEM_PRINCIPAL = "system";
    private static final String ANONYMOUS_PRINCIPAL = "anonymousUser";

    private final AuditService auditService;
    private final AuditConfigurationProperties auditConfig;

    @Around("@annotation(stirling.software.proprietary.audit.Audited)")
    public Object auditMethod(ProceedingJoinPoint joinPoint) throws Throwable {
        MethodSignature signature = (MethodSignature) joinPoint.getSignature();
        Method method = signature.getMethod();
        Audited auditedAnnotation = method.getAnnotation(Audited.class);

        // Fast path: use unified check to determine if we should audit
        // This avoids all data collection if auditing is disabled
        if (!auditService.shouldAudit(method, auditConfig)) {
            return joinPoint.proceed();
        }

        // EARLY CAPTURE: Try to get from MDC first (propagated from background threads)
        // If not found, capture from SecurityContext on request thread
        String capturedPrincipal = MDC.get("auditPrincipal");
        if (capturedPrincipal == null) {
            // Fallback: Capture from SecurityContext if running in request thread
            capturedPrincipal = auditService.captureCurrentPrincipal();
        }

        String capturedOrigin = MDC.get("auditOrigin");
        if (capturedOrigin == null) {
            // Fallback: Capture from SecurityContext if running in request thread
            capturedOrigin = auditService.captureCurrentOrigin();
        }

        ServletRequestAttributes attrs =
                (ServletRequestAttributes) RequestContextHolder.getRequestAttributes();
        HttpServletRequest req = attrs != null ? attrs.getRequest() : null;

        String capturedIp = MDC.get("auditIp");
        if (capturedIp == null) {
            // Fallback: Try to extract from request if available
            capturedIp = auditService.extractClientIp(req);
        }

        // Only create the map once we know we'll use it
        Map<String, Object> auditData =
                auditService.createBaseAuditData(joinPoint, auditedAnnotation.level());

        // Add HTTP information if we're in a web context
        if (attrs != null) {
            String path = req.getRequestURI();
            String httpMethod = req.getMethod();
            auditService.addHttpData(auditData, httpMethod, path, auditedAnnotation.level());
            auditService.addFileData(auditData, joinPoint, auditedAnnotation.level());

            // File operation details logged at DEBUG level for verification
            if (auditData.containsKey("files") || auditData.containsKey("filename")) {
                log.debug(
                        "@Audited method file operation - Principal: {}, Origin: {}, IP: {}, Method: {}, Path: {}, Files: {}",
                        capturedPrincipal,
                        capturedOrigin,
                        capturedIp,
                        httpMethod,
                        path,
                        auditData.getOrDefault("files", auditData.getOrDefault("filename", "N/A")));
            }
            if (auditData.containsKey("fileHash") || auditData.containsKey("hash")) {
                log.debug(
                        "@Audited file hash captured - Hash: {}, Document: {}",
                        auditData.getOrDefault("fileHash", auditData.getOrDefault("hash", "N/A")),
                        auditData.getOrDefault("filename", "N/A"));
            }
        }

        // Add method arguments if requested (captured at all audit levels for operational context)
        if (auditedAnnotation.includeArgs()) {
            auditService.addMethodArguments(auditData, joinPoint, auditedAnnotation.level());
        }

        // Record start time for latency calculation
        long startTime = System.currentTimeMillis();
        Object result;
        Integer handlerStatus = null;
        try {
            // Execute the method
            result = joinPoint.proceed();

            handlerStatus = auditService.responseStatus(result);
            if (AuditContext.secondFactorRequired(req)) {
                auditData.put("status", AuditContext.STATUS_CHALLENGED);
            } else if (handlerStatus != null && handlerStatus >= 400) {
                auditData.put("status", "failure");
            } else {
                auditData.put("status", "success");
            }

            // Add result only if requested in annotation AND operation result capture is enabled
            boolean includeResult =
                    auditedAnnotation.includeResult()
                            && auditService.shouldCaptureOperationResults();

            if (includeResult && result != null) {
                // Use safe string conversion with size limiting
                auditData.put("result", auditService.safeToString(result, 1000));
            }

            return result;
        } catch (Throwable ex) {
            // Always add failure information regardless of level
            auditData.put("status", "failure");
            auditData.put("errorType", ex.getClass().getName());
            auditData.put("errorMessage", ex.getMessage());

            // Re-throw the exception
            throw ex;
        } finally {
            // Add timing information - use isHttpRequest=false to ensure we get timing for non-HTTP
            // methods
            HttpServletResponse resp = attrs != null ? attrs.getResponse() : null;
            boolean isHttpRequest = attrs != null;
            auditService.addTimingData(
                    auditData, startTime, resp, auditedAnnotation.level(), isHttpRequest);

            // The aspect wraps the handler, so Spring has not written the ResponseEntity to the
            // servlet response yet and addTimingData's resp.getStatus() is still 200. The status
            // the handler returned is the real one, so it lands last.
            if (handlerStatus != null) {
                auditData.put("statusCode", handlerStatus);
            }

            // Merge controller-set policy context + the internal-automation marker onto the event.
            auditService.addAutomationContext(auditData, req);

            String subject = AuditContext.subject(req);
            String actor = subject != null ? subject : capturedPrincipal;
            auditData.put("principal", actor);
            String attempted = AuditContext.attemptedSubject(req);
            if (attempted != null) {
                auditData.put("attemptedUsername", attempted);
            }

            // Resolve the event type based on annotation and context
            String httpMethod = null;
            String path = null;
            if (attrs != null) {
                httpMethod = req.getMethod();
                path = req.getRequestURI();
            }

            AuditEventType eventType =
                    auditService.resolveEventType(
                            method,
                            joinPoint.getTarget().getClass(),
                            path,
                            httpMethod,
                            auditedAnnotation);
            if (eventType == AuditEventType.USER_LOGIN
                    && "success".equals(auditData.get("status"))
                    && redirectsBackToSignIn(resp)) {
                auditData.put("status", "failure");
            }
            eventType = signInOutcomeType(eventType, auditData);
            // SSO failure handlers run before the anonymous filter, so the empty security context
            // falls back to "system" and would credit a stranger's failed sign-in to the server.
            if (eventType == AuditEventType.USER_FAILED_LOGIN
                    && attrs != null
                    && SYSTEM_PRINCIPAL.equals(actor)) {
                actor = ANONYMOUS_PRINCIPAL;
                auditData.put("principal", actor);
            }

            // Check if we should use string type instead
            String typeString = auditedAnnotation.typeString();
            if (eventType == AuditEventType.HTTP_REQUEST && StringUtils.isNotEmpty(typeString)) {
                // Use the string type with early-captured values
                auditService.audit(
                        actor,
                        capturedOrigin,
                        capturedIp,
                        typeString,
                        auditData,
                        auditedAnnotation.level());
            } else {
                // Use the enum type with early-captured values
                auditService.audit(
                        actor,
                        capturedOrigin,
                        capturedIp,
                        eventType,
                        auditData,
                        auditedAnnotation.level());
            }
        }
    }

    // The SSO success handlers refuse an account by redirecting to the login or logout page, which
    // a
    // signed-in user is never sent to.
    private static boolean redirectsBackToSignIn(HttpServletResponse response) {
        String location = response != null ? response.getHeader(HttpHeaders.LOCATION) : null;
        if (location == null) {
            return false;
        }
        try {
            String path = URI.create(location).getPath();
            return path != null && (path.endsWith("/login") || path.endsWith("/logout"));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /**
     * A rejected sign-in is a failed login, whichever handler recorded it: the password endpoint
     * returns its rejection from a USER_LOGIN method, and the SSO failure handlers return normally.
     */
    private static AuditEventType signInOutcomeType(
            AuditEventType eventType, Map<String, Object> auditData) {
        if (eventType == AuditEventType.USER_LOGIN && "failure".equals(auditData.get("status"))) {
            return AuditEventType.USER_FAILED_LOGIN;
        }
        if (eventType == AuditEventType.USER_FAILED_LOGIN) {
            auditData.put("status", "failure");
        }
        return eventType;
    }
}
