package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.SQLException;
import java.util.Locale;

import org.junit.jupiter.api.Test;

import stirling.software.SPDF.exception.GlobalExceptionHandler;
import stirling.software.SPDF.testutil.FakeHttpServletRequest;
import stirling.software.SPDF.testutil.FakeHttpServletResponse;
import stirling.software.common.configuration.Environment;
import stirling.software.common.i18n.MessageSource;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ProblemDetail;
import stirling.software.common.web.ResponseEntity;

import tools.jackson.databind.json.JsonMapper;

/** The catch-all error response must never echo internal exception details to clients. */
class FallbackErrorResponseTest {

    @Test
    void fallbackErrorHidesInternalMessagesEvenWhenRequested() throws Exception {
        MessageSource messageSource = mock(MessageSource.class);
        when(messageSource.getMessage(anyString(), any(), anyString(), any(Locale.class)))
                .thenAnswer(inv -> inv.getArgument(2));
        Environment environment = mock(Environment.class);
        when(environment.getActiveProfiles()).thenReturn(new String[] {});
        GlobalExceptionHandler handler = new GlobalExceptionHandler(messageSource, environment);

        FakeHttpServletRequest request = new FakeHttpServletRequest("GET", "/api/v1/auth/me");
        request.setParameter("message", "true");
        request.setParameter("trace", "true");
        String internalMessage = "Could not connect to jdbc:postgresql://private-db/internal";

        ResponseEntity<ProblemDetail> response =
                handler.handleGenericException(
                        new SQLException(internalMessage), request, new FakeHttpServletResponse());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        ProblemDetail body = response.getBody();
        assertThat(body.getProperties()).doesNotContainKeys("trace", "exception", "debugMessage");
        String json = JsonMapper.builder().build().writeValueAsString(body);
        assertThat(json).doesNotContain(internalMessage).doesNotContain("SQLException");
    }
}
