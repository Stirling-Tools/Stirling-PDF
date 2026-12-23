package stirling.software.proprietary.audit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;

import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.reflect.MethodSignature;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.config.AuditConfigurationProperties;
import stirling.software.proprietary.service.AuditService;

class AuditAspectTest {

    static class LoginTarget {
        @Audited(type = AuditEventType.USER_LOGIN, level = AuditLevel.BASIC)
        public ResponseEntity<?> login() {
            return ResponseEntity.ok().build();
        }
    }

    @Test
    void errorResponseIsRecordedAsFailureWithItsStatus() throws Throwable {
        Map<String, Object> data =
                recordedData(ResponseEntity.status(HttpStatus.UNAUTHORIZED).build());

        assertEquals("failure", data.get("status"));
        assertEquals(401, data.get("statusCode"));
        assertEquals("alice", data.get("principal"));
    }

    @Test
    void successfulResponseIsRecordedAsSuccess() throws Throwable {
        Map<String, Object> data = recordedData(ResponseEntity.ok().build());

        assertEquals("success", data.get("status"));
        assertEquals(200, data.get("statusCode"));
    }

    @Test
    void nonResponseResultIsRecordedAsSuccess() throws Throwable {
        Map<String, Object> data = recordedData("done");

        assertEquals("success", data.get("status"));
        assertFalse(data.containsKey("statusCode"));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> recordedData(Object result) throws Throwable {
        AuditService auditService = mock(AuditService.class);
        AuditConfigurationProperties config =
                new AuditConfigurationProperties(new ApplicationProperties());
        Method method = LoginTarget.class.getMethod("login");
        when(auditService.shouldAudit(method, config)).thenReturn(true);
        when(auditService.createBaseAuditData(any(), any())).thenReturn(new HashMap<>());
        when(auditService.resolveEventType(any(), any(), any(), any(), any()))
                .thenReturn(AuditEventType.USER_LOGIN);
        when(auditService.resolveEventPrincipal(any(), any())).thenReturn("alice");

        MethodSignature signature = mock(MethodSignature.class);
        when(signature.getMethod()).thenReturn(method);
        ProceedingJoinPoint joinPoint = mock(ProceedingJoinPoint.class);
        when(joinPoint.getSignature()).thenReturn(signature);
        when(joinPoint.getTarget()).thenReturn(new LoginTarget());
        when(joinPoint.proceed()).thenReturn(result);

        new AuditAspect(auditService, config).auditMethod(joinPoint);

        ArgumentCaptor<Map<String, Object>> captured = ArgumentCaptor.forClass(Map.class);
        verify(auditService)
                .audit(
                        eq("alice"),
                        any(),
                        any(),
                        eq(AuditEventType.USER_LOGIN),
                        captured.capture(),
                        eq(AuditLevel.BASIC));
        return captured.getValue();
    }
}
