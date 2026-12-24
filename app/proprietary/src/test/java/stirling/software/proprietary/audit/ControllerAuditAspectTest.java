package stirling.software.proprietary.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;

import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.Signature;
import org.aspectj.lang.reflect.MethodSignature;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.MDC;
import org.springframework.boot.actuate.audit.AuditEvent;
import org.springframework.boot.actuate.audit.AuditEventRepository;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.config.CustomAuditEventRepository;
import stirling.software.proprietary.model.security.PersistentAuditEvent;
import stirling.software.proprietary.repository.PersistentAuditEventRepository;
import stirling.software.proprietary.service.AuditService;

import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
class ControllerAuditAspectTest {

    @Mock private AuditService auditService;

    private AuditConfigurationProperties auditConfig;
    private ControllerAuditAspect aspect;

    @BeforeEach
    void setUp() {
        // Default config: enabled=true, level=STANDARD(2)
        auditConfig = new AuditConfigurationProperties(new ApplicationProperties());
        aspect = new ControllerAuditAspect(auditService, auditConfig);
    }

    @AfterEach
    void tearDown() {
        MDC.clear();
    }

    private ProceedingJoinPoint joinPointFor(String methodName) throws Exception {
        ProceedingJoinPoint jp = mock(ProceedingJoinPoint.class);
        MethodSignature sig = mock(MethodSignature.class);
        Method method = SampleController.class.getMethod(methodName);
        lenient().when(jp.getSignature()).thenReturn((Signature) sig);
        lenient().when(sig.getMethod()).thenReturn(method);
        lenient().when(jp.getTarget()).thenReturn(new SampleController());
        lenient().when(jp.getArgs()).thenReturn(new Object[0]);
        return jp;
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void verboseAuditPersistsOutcomesWithoutPasswordArguments(boolean fail) throws Throwable {
        var properties = new ApplicationProperties();
        properties.getPremium().getEnterpriseFeatures().getAudit().setEnabled(true);
        properties.getPremium().getEnterpriseFeatures().getAudit().setLevel(3);
        var config = new AuditConfigurationProperties(properties);
        var persisted = mock(PersistentAuditEventRepository.class);
        var writer =
                new CustomAuditEventRepository(
                        persisted, JsonMapper.builder().build(), mock(AuditLogStream.class));
        var service = new AuditService(writer, config, true, null, null);
        var realAspect = new ControllerAuditAspect(service, config);
        var jp = mock(ProceedingJoinPoint.class);
        var sig = mock(MethodSignature.class);
        when(jp.getSignature()).thenReturn(sig);
        when(sig.getMethod())
                .thenReturn(
                        SampleController.class.getMethod(
                                "passwordEndpoint", String.class, Map.class));
        when(sig.getParameterNames()).thenReturn(new String[] {"password", "request"});
        when(jp.getTarget()).thenReturn(new SampleController());
        var request =
                Map.of(
                        "ownerPassword",
                        "owner-secret",
                        "keyLength",
                        256,
                        "nested",
                        Map.of("sourcePassword", "source-secret"));
        when(jp.getArgs()).thenReturn(new Object[] {"restore-secret", request});
        if (fail) {
            when(jp.proceed()).thenThrow(new IllegalArgumentException("Invalid PDF"));
            assertThatThrownBy(() -> realAspect.auditPostMethod(jp))
                    .isInstanceOf(IllegalArgumentException.class);
        } else {
            when(jp.proceed()).thenReturn("done");
            assertThat(realAspect.auditPostMethod(jp)).isEqualTo("done");
        }

        var captor = ArgumentCaptor.forClass(PersistentAuditEvent.class);
        verify(persisted).save(captor.capture());
        assertThat(captor.getValue().getData())
                .contains(fail ? "failure" : "success", "keyLength=256")
                .doesNotContain("restore-secret", "owner-secret", "source-secret");
        assertThat(request.get("ownerPassword")).isEqualTo("owner-secret");
    }

    @Test
    void errorResponseIsRecordedAsFailureWithItsStatus() throws Throwable {
        var properties = new ApplicationProperties();
        properties.getPremium().getEnterpriseFeatures().getAudit().setLevel(2);
        var config = new AuditConfigurationProperties(properties);
        var writer = mock(AuditEventRepository.class);
        var realAspect =
                new ControllerAuditAspect(
                        new AuditService(writer, config, true, null, null), config);
        var jp = mock(ProceedingJoinPoint.class);
        var sig = mock(MethodSignature.class);
        when(jp.getSignature()).thenReturn(sig);
        when(sig.getMethod())
                .thenReturn(
                        SampleController.class.getMethod(
                                "passwordEndpoint", String.class, Map.class));
        when(jp.getTarget()).thenReturn(new SampleController());
        lenient().when(jp.getArgs()).thenReturn(new Object[] {"x", Map.of()});
        when(jp.proceed()).thenReturn(ResponseEntity.status(HttpStatus.FORBIDDEN).build());

        realAspect.auditPostMethod(jp);

        var captor = ArgumentCaptor.forClass(AuditEvent.class);
        verify(writer).add(captor.capture());
        assertThat(captor.getValue().getData())
                .containsEntry("outcome", "failure")
                .containsEntry("statusCode", 403);
    }

    @Nested
    @DisplayName("fast path")
    class FastPath {

        @Test
        @DisplayName("shouldAudit false proceeds without recording")
        void skipsWhenShouldAuditFalse() throws Throwable {
            ProceedingJoinPoint jp = joinPointFor("getEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(false);
            when(jp.proceed()).thenReturn("ok");

            Object result = aspect.auditGetMethod(jp);

            assertThat(result).isEqualTo("ok");
            verify(jp).proceed();
            verify(auditService, never())
                    .audit(
                            any(String.class),
                            any(String.class),
                            any(),
                            any(AuditEventType.class),
                            anyMap(),
                            any(AuditLevel.class));
        }
    }

    @Nested
    @DisplayName("success path")
    class SuccessPath {

        @Test
        @DisplayName("records success outcome and returns result")
        void recordsSuccess() throws Throwable {
            ProceedingJoinPoint jp = joinPointFor("postEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(true);
            when(auditService.captureCurrentPrincipal()).thenReturn("alice");
            when(auditService.captureCurrentOrigin()).thenReturn("WEB");
            when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                    .thenReturn(new HashMap<>());
            when(auditService.resolveEventType(
                            any(Method.class), any(Class.class), any(), eq("POST"), isNull()))
                    .thenReturn(AuditEventType.PDF_PROCESS);
            when(jp.proceed()).thenReturn("done");

            Object result = aspect.auditPostMethod(jp);

            assertThat(result).isEqualTo("done");

            ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
            verify(auditService)
                    .audit(
                            eq("alice"),
                            eq("WEB"),
                            any(),
                            eq(AuditEventType.PDF_PROCESS),
                            dataCaptor.capture(),
                            any(AuditLevel.class));
            assertThat(dataCaptor.getValue()).containsEntry("outcome", "success");
        }

        @Test
        @DisplayName("records failure when the handler returns an error response")
        void recordsFailureOnErrorResponse() throws Throwable {
            MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/sample");
            RequestContextHolder.setRequestAttributes(
                    new ServletRequestAttributes(request, new MockHttpServletResponse()));
            try {
                ProceedingJoinPoint jp = joinPointFor("postEndpoint");
                when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                        .thenReturn(true);
                when(auditService.captureCurrentPrincipal()).thenReturn("alice");
                when(auditService.captureCurrentOrigin()).thenReturn("WEB");
                when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                        .thenReturn(new HashMap<>());
                when(auditService.resolveEventType(
                                any(Method.class), any(Class.class), any(), eq("POST"), isNull()))
                        .thenReturn(AuditEventType.PDF_PROCESS);
                ResponseEntity<String> rejected =
                        ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("nope");
                when(jp.proceed()).thenReturn(rejected);

                aspect.auditPostMethod(jp);

                ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
                verify(auditService)
                        .audit(
                                eq("alice"),
                                eq("WEB"),
                                any(),
                                eq(AuditEventType.PDF_PROCESS),
                                dataCaptor.capture(),
                                any(AuditLevel.class));
                assertThat(dataCaptor.getValue())
                        .containsEntry("outcome", "failure")
                        .containsEntry("statusCode", 401);
            } finally {
                RequestContextHolder.resetRequestAttributes();
            }
        }

        @Test
        @DisplayName("prefers the subject the handler recorded over the security principal")
        void prefersRecordedSubject() throws Throwable {
            MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/sample");
            AuditContext.setSubject(request, "qa-member-delta");
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
            try {
                ProceedingJoinPoint jp = joinPointFor("postEndpoint");
                when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                        .thenReturn(true);
                when(auditService.captureCurrentPrincipal()).thenReturn("anonymousUser");
                when(auditService.captureCurrentOrigin()).thenReturn("WEB");
                when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                        .thenReturn(new HashMap<>(Map.of("principal", "anonymousUser")));
                when(auditService.resolveEventType(
                                any(Method.class), any(Class.class), any(), eq("POST"), isNull()))
                        .thenReturn(AuditEventType.USER_LOGIN);
                when(jp.proceed()).thenReturn("done");

                aspect.auditPostMethod(jp);

                ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
                verify(auditService)
                        .audit(
                                eq("qa-member-delta"),
                                eq("WEB"),
                                any(),
                                eq(AuditEventType.USER_LOGIN),
                                dataCaptor.capture(),
                                any(AuditLevel.class));
                assertThat(dataCaptor.getValue()).containsEntry("principal", "qa-member-delta");
            } finally {
                RequestContextHolder.resetRequestAttributes();
            }
        }

        @Test
        @DisplayName("records an unverified identity as data, never as the principal")
        void keepsAttemptedSubjectOutOfThePrincipal() throws Throwable {
            MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/sample");
            AuditContext.setAttemptedSubject(request, "victim@example.com");
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
            try {
                ProceedingJoinPoint jp = joinPointFor("postEndpoint");
                when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                        .thenReturn(true);
                when(auditService.captureCurrentPrincipal()).thenReturn("anonymousUser");
                when(auditService.captureCurrentOrigin()).thenReturn("WEB");
                when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                        .thenReturn(new HashMap<>());
                when(auditService.resolveEventType(
                                any(Method.class), any(Class.class), any(), eq("POST"), isNull()))
                        .thenReturn(AuditEventType.USER_LOGIN);
                when(jp.proceed()).thenReturn("done");

                aspect.auditPostMethod(jp);

                ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
                verify(auditService)
                        .audit(
                                eq("anonymousUser"),
                                eq("WEB"),
                                any(),
                                eq(AuditEventType.USER_LOGIN),
                                dataCaptor.capture(),
                                any(AuditLevel.class));
                assertThat(dataCaptor.getValue())
                        .containsEntry("attemptedUsername", "victim@example.com");
            } finally {
                RequestContextHolder.resetRequestAttributes();
            }
        }

        @Test
        @DisplayName("reuses MDC principal/origin when present (no re-capture)")
        void reusesMdcContext() throws Throwable {
            MDC.put("auditPrincipal", "fromMdc");
            MDC.put("auditOrigin", "API");
            ProceedingJoinPoint jp = joinPointFor("postEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(true);
            when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                    .thenReturn(new HashMap<>());
            when(auditService.resolveEventType(
                            any(Method.class), any(Class.class), any(), eq("POST"), isNull()))
                    .thenReturn(AuditEventType.PDF_PROCESS);
            when(jp.proceed()).thenReturn("done");

            aspect.auditPostMethod(jp);

            // Principal/origin already in MDC, so service capture must not be called
            verify(auditService, never()).captureCurrentPrincipal();
            verify(auditService, never()).captureCurrentOrigin();
            verify(auditService)
                    .audit(
                            eq("fromMdc"),
                            eq("API"),
                            any(),
                            eq(AuditEventType.PDF_PROCESS),
                            anyMap(),
                            any(AuditLevel.class));
        }
    }

    @Nested
    @DisplayName("failure path")
    class FailurePath {

        @Test
        @DisplayName("records failure outcome and rethrows")
        void recordsFailureAndRethrows() throws Throwable {
            ProceedingJoinPoint jp = joinPointFor("postEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(true);
            when(auditService.captureCurrentPrincipal()).thenReturn("alice");
            when(auditService.captureCurrentOrigin()).thenReturn("WEB");
            when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                    .thenReturn(new HashMap<>());
            when(auditService.resolveEventType(
                            any(Method.class), any(Class.class), any(), eq("POST"), isNull()))
                    .thenReturn(AuditEventType.PDF_PROCESS);
            when(jp.proceed()).thenThrow(new IllegalStateException("boom"));

            assertThatThrownBy(() -> aspect.auditPostMethod(jp))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("boom");

            ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
            verify(auditService)
                    .audit(
                            eq("alice"),
                            eq("WEB"),
                            any(),
                            eq(AuditEventType.PDF_PROCESS),
                            dataCaptor.capture(),
                            any(AuditLevel.class));
            Map<String, Object> data = dataCaptor.getValue();
            assertThat(data).containsEntry("outcome", "failure");
            assertThat(data).containsEntry("errorType", "IllegalStateException");
            assertThat(data).containsEntry("errorMessage", "boom");
        }

        @Test
        @DisplayName("failure while capturing context leaves nothing in the MDC")
        void captureFailureRestoresMdc() throws Throwable {
            ProceedingJoinPoint jp = joinPointFor("postEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(true);
            when(auditService.captureCurrentPrincipal()).thenReturn("alice");
            when(auditService.captureCurrentOrigin()).thenThrow(new IllegalStateException("boom"));

            assertThatThrownBy(() -> aspect.auditPostMethod(jp))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("boom");

            assertThat(MDC.get("auditPrincipal")).isNull();
            assertThat(MDC.get("auditOrigin")).isNull();
            verify(jp, never()).proceed();
        }
    }

    @Nested
    @DisplayName("@Audited delegation")
    class AuditedDelegation {

        @Test
        @DisplayName("annotated method proceeds without double-auditing")
        void annotatedMethodSkips() throws Throwable {
            ProceedingJoinPoint jp = joinPointFor("annotatedEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(true);
            when(auditService.captureCurrentPrincipal()).thenReturn("alice");
            when(auditService.captureCurrentOrigin()).thenReturn("WEB");
            when(jp.proceed()).thenReturn("ok");

            Object result = aspect.auditPostMethod(jp);

            assertThat(result).isEqualTo("ok");
            // @Audited methods are handled by AuditAspect, so this aspect must not record
            verify(auditService, never())
                    .audit(
                            any(String.class),
                            any(String.class),
                            any(),
                            any(AuditEventType.class),
                            anyMap(),
                            any(AuditLevel.class));
        }
    }

    @Nested
    @DisplayName("operation result capture")
    class OperationResults {

        @Test
        @DisplayName("captures result when enabled and non-UI type")
        void capturesResult() throws Throwable {
            ProceedingJoinPoint jp = joinPointFor("postEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(true);
            when(auditService.captureCurrentPrincipal()).thenReturn("alice");
            when(auditService.captureCurrentOrigin()).thenReturn("WEB");
            when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                    .thenReturn(new HashMap<>());
            when(auditService.resolveEventType(
                            any(Method.class), any(Class.class), any(), eq("POST"), isNull()))
                    .thenReturn(AuditEventType.PDF_PROCESS);
            when(auditService.shouldCaptureOperationResults()).thenReturn(true);
            when(auditService.safeToString(eq("done"), anyInt())).thenReturn("done");
            when(jp.proceed()).thenReturn("done");

            aspect.auditPostMethod(jp);

            ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
            verify(auditService)
                    .audit(
                            eq("alice"),
                            eq("WEB"),
                            any(),
                            eq(AuditEventType.PDF_PROCESS),
                            dataCaptor.capture(),
                            any(AuditLevel.class));
            assertThat(dataCaptor.getValue()).containsEntry("result", "done");
        }

        @Test
        @DisplayName("UI_DATA result is not captured")
        void uiDataResultSkipped() throws Throwable {
            ProceedingJoinPoint jp = joinPointFor("getEndpoint");
            when(auditService.shouldAudit(any(), any(Method.class), eq(auditConfig)))
                    .thenReturn(true);
            when(auditService.captureCurrentPrincipal()).thenReturn("alice");
            when(auditService.captureCurrentOrigin()).thenReturn("WEB");
            when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                    .thenReturn(new HashMap<>());
            when(auditService.resolveEventType(
                            any(Method.class), any(Class.class), any(), eq("GET"), isNull()))
                    .thenReturn(AuditEventType.UI_DATA);
            lenient().when(auditService.shouldCaptureOperationResults()).thenReturn(true);
            when(jp.proceed()).thenReturn("payload");

            aspect.auditGetMethod(jp);

            ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
            verify(auditService)
                    .audit(
                            eq("alice"),
                            eq("WEB"),
                            any(),
                            eq(AuditEventType.UI_DATA),
                            dataCaptor.capture(),
                            any(AuditLevel.class));
            assertThat(dataCaptor.getValue()).doesNotContainKey("result");
        }
    }

    @SuppressWarnings("unchecked")
    private static ArgumentCaptor<Map<String, Object>> mapCaptor() {
        return ArgumentCaptor.forClass(Map.class);
    }

    /** Sample controller whose methods carry the web-mapping annotations the aspect inspects. */
    public static class SampleController {

        @PostMapping("/api/v1/security/restore-pdf-protection")
        public String passwordEndpoint(String password, Map<String, Object> request) {
            return "done";
        }

        @GetMapping("/api/v1/sample")
        public String getEndpoint() {
            return "get";
        }

        @PostMapping("/api/v1/sample")
        public String postEndpoint() {
            return "post";
        }

        @PostMapping("/api/v1/annotated")
        @Audited(type = AuditEventType.USER_PROFILE_UPDATE, level = AuditLevel.BASIC)
        public String annotatedEndpoint() {
            return "annotated";
        }
    }
}
