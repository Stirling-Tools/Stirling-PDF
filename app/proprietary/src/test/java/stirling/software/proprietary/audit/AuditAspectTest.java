package stirling.software.proprietary.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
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
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.service.AuditService;

@ExtendWith(MockitoExtension.class)
class AuditAspectTest {

    @Mock private AuditService auditService;

    private AuditConfigurationProperties auditConfig;
    private AuditAspect aspect;
    private MockHttpServletRequest request;

    @BeforeEach
    void setUp() {
        auditConfig = new AuditConfigurationProperties(new ApplicationProperties());
        aspect = new AuditAspect(auditService, auditConfig);
        request = new MockHttpServletRequest("POST", "/api/v1/auth/login");
        RequestContextHolder.setRequestAttributes(
                new ServletRequestAttributes(request, new MockHttpServletResponse()));
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
        MDC.clear();
    }

    @Test
    @DisplayName("keeps the handler's status when the servlet response still reads 200")
    void handlerStatusSurvivesTimingData() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        ResponseEntity<String> rejected = ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("no");
        when(jp.proceed()).thenReturn(rejected);
        // Stand-in for the real addTimingData, which reads the not-yet-written servlet response.
        doAnswer(
                        invocation -> {
                            invocation
                                    .<Map<String, Object>>getArgument(0)
                                    .putIfAbsent("statusCode", HttpStatus.OK.value());
                            return null;
                        })
                .when(auditService)
                .addTimingData(anyMap(), anyLong(), any(), any(AuditLevel.class), anyBoolean());

        aspect.auditMethod(jp);

        assertThat(recordedData())
                .containsEntry("status", "failure")
                .containsEntry("statusCode", 401);
    }

    @Test
    void anonymousRejectionTakesTheAccountTheControllerNamed() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        when(jp.proceed()).thenReturn(ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("no"));
        when(auditService.resolveEventPrincipal(eq("anonymousUser"), any())).thenReturn("alice");

        aspect.auditMethod(jp);

        ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
        verify(auditService)
                .audit(
                        eq("alice"),
                        any(),
                        any(),
                        eq(AuditEventType.USER_FAILED_LOGIN),
                        dataCaptor.capture(),
                        any(AuditLevel.class));
        assertThat(dataCaptor.getValue()).containsEntry("principal", "alice");
    }

    @Test
    void successfulResponseKeepsItsStatusCode() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        when(jp.proceed()).thenReturn(ResponseEntity.ok("in"));

        aspect.auditMethod(jp);

        assertThat(recordedData())
                .containsEntry("status", "success")
                .containsEntry("statusCode", 200);
    }

    @Test
    void nonResponseResultIsRecordedAsSuccess() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        when(jp.proceed()).thenReturn("done");

        aspect.auditMethod(jp);

        assertThat(recordedData())
                .containsEntry("status", "success")
                .doesNotContainKey("statusCode");
    }

    @Test
    @DisplayName("records an unverified identity as data, not as the principal")
    void keepsAttemptedSubjectOutOfThePrincipal() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        AuditContext.setAttemptedSubject(request, "victim@example.com");
        ResponseEntity<String> rejected = ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("no");
        when(jp.proceed()).thenReturn(rejected);

        aspect.auditMethod(jp);

        ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
        verify(auditService)
                .audit(
                        eq("anonymousUser"),
                        eq("WEB"),
                        any(),
                        eq(AuditEventType.USER_FAILED_LOGIN),
                        dataCaptor.capture(),
                        any(AuditLevel.class));
        assertThat(dataCaptor.getValue()).containsEntry("attemptedUsername", "victim@example.com");
    }

    @Test
    @DisplayName("records the verified subject as the principal")
    void promotesVerifiedSubject() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        AuditContext.setAttemptedSubject(request, "alice@example.com");
        AuditContext.setSubject(request, "alice@example.com");
        when(jp.proceed()).thenReturn(ResponseEntity.ok("in"));

        aspect.auditMethod(jp);

        ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
        verify(auditService)
                .audit(
                        eq("alice@example.com"),
                        eq("WEB"),
                        any(),
                        eq(AuditEventType.USER_LOGIN),
                        dataCaptor.capture(),
                        any(AuditLevel.class));
        assertThat(dataCaptor.getValue()).containsEntry("principal", "alice@example.com");
    }

    @Test
    @DisplayName("an SSO failure handler records a failed outcome by an anonymous caller")
    void failedLoginHandlerRecordsFailure() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        when(jp.proceed()).thenReturn(null);
        when(auditService.captureCurrentPrincipal()).thenReturn("system");
        when(auditService.resolveEventType(any(), any(Class.class), any(), any(), any()))
                .thenReturn(AuditEventType.USER_FAILED_LOGIN);

        aspect.auditMethod(jp);

        ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
        verify(auditService)
                .audit(
                        eq("anonymousUser"),
                        any(),
                        any(),
                        eq(AuditEventType.USER_FAILED_LOGIN),
                        dataCaptor.capture(),
                        any(AuditLevel.class));
        assertThat(dataCaptor.getValue())
                .containsEntry("status", "failure")
                .containsEntry("principal", "anonymousUser");
    }

    @Test
    @DisplayName("a sign-in waiting for its two-factor code is a challenge, not a failed login")
    void secondFactorChallengeIsNotAFailedLogin() throws Throwable {
        ProceedingJoinPoint jp = joinPointFor("login");
        AuditContext.setAttemptedSubject(request, "alice@example.com");
        AuditContext.markSecondFactorRequired(request);
        ResponseEntity<String> challenge =
                ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("mfa_required");
        when(jp.proceed()).thenReturn(challenge);

        aspect.auditMethod(jp);

        ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
        verify(auditService)
                .audit(
                        eq("anonymousUser"),
                        any(),
                        any(),
                        eq(AuditEventType.USER_LOGIN),
                        dataCaptor.capture(),
                        any(AuditLevel.class));
        assertThat(dataCaptor.getValue())
                .containsEntry("status", AuditContext.STATUS_CHALLENGED)
                .containsEntry("attemptedUsername", "alice@example.com");
    }

    @ParameterizedTest
    @CsvSource({
        "/pdf/logout?userIsDisabled=true, USER_FAILED_LOGIN, failure",
        "https://app.example/login?errorOAuth=invalidUsername, USER_FAILED_LOGIN, failure",
        "/auth/callback#access_token=token, USER_LOGIN, success",
        "/login#access_token=token, USER_LOGIN, success",
        "/login#other=value, USER_FAILED_LOGIN, failure"
    })
    void ssoSuccessHandlerRefusalIsAFailedLogin(
            String location, AuditEventType expectedType, String expectedStatus) throws Throwable {
        MockHttpServletResponse response = new MockHttpServletResponse();
        response.sendRedirect(location);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request, response));
        ProceedingJoinPoint jp = joinPointFor("login");
        when(jp.proceed()).thenReturn(null);

        aspect.auditMethod(jp);

        ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
        verify(auditService)
                .audit(
                        any(),
                        any(),
                        any(),
                        eq(expectedType),
                        dataCaptor.capture(),
                        any(AuditLevel.class));
        assertThat(dataCaptor.getValue()).containsEntry("status", expectedStatus);
    }

    @Test
    void verifiedSubjectIsRecordedInFull() throws Throwable {
        String longUsername = "a".repeat(240) + "@example.com";
        ProceedingJoinPoint jp = joinPointFor("login");
        AuditContext.setSubject(request, longUsername);
        when(jp.proceed()).thenReturn(ResponseEntity.ok("in"));

        aspect.auditMethod(jp);

        verify(auditService)
                .audit(
                        eq(longUsername),
                        any(),
                        any(),
                        any(AuditEventType.class),
                        anyMap(),
                        any(AuditLevel.class));
    }

    private Map<String, Object> recordedData() {
        ArgumentCaptor<Map<String, Object>> dataCaptor = mapCaptor();
        verify(auditService)
                .audit(
                        any(),
                        any(),
                        any(),
                        any(AuditEventType.class),
                        dataCaptor.capture(),
                        any(AuditLevel.class));
        return dataCaptor.getValue();
    }

    @SuppressWarnings("unchecked")
    private static ArgumentCaptor<Map<String, Object>> mapCaptor() {
        return ArgumentCaptor.forClass(Map.class);
    }

    private ProceedingJoinPoint joinPointFor(String methodName) throws Exception {
        ProceedingJoinPoint jp = mock(ProceedingJoinPoint.class);
        MethodSignature sig = mock(MethodSignature.class);
        Method method = SampleAuthController.class.getMethod(methodName);
        lenient().when(jp.getSignature()).thenReturn((Signature) sig);
        lenient().when(sig.getMethod()).thenReturn(method);
        lenient().when(jp.getTarget()).thenReturn(new SampleAuthController());
        lenient().when(jp.getArgs()).thenReturn(new Object[0]);
        lenient().when(auditService.shouldAudit(method, auditConfig)).thenReturn(true);
        lenient().when(auditService.captureCurrentPrincipal()).thenReturn("anonymousUser");
        lenient()
                .when(auditService.resolveEventPrincipal(any(), any()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        lenient().when(auditService.captureCurrentOrigin()).thenReturn("WEB");
        lenient()
                .when(auditService.createBaseAuditData(eq(jp), any(AuditLevel.class)))
                .thenReturn(new HashMap<>(Map.of("principal", "anonymousUser")));
        lenient()
                .when(
                        auditService.resolveEventType(
                                eq(method),
                                any(Class.class),
                                any(),
                                eq("POST"),
                                any(Audited.class)))
                .thenReturn(AuditEventType.USER_LOGIN);
        return jp;
    }

    public static class SampleAuthController {
        @Audited(type = AuditEventType.USER_LOGIN, level = AuditLevel.BASIC)
        public ResponseEntity<String> login() {
            return ResponseEntity.ok("in");
        }
    }
}
