package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.IOException;

import org.junit.jupiter.api.Test;
import org.springframework.boot.webmvc.error.DefaultErrorAttributes;
import org.springframework.http.server.observation.ServerRequestObservationContext;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.FailureReason;

class FailureReasonConventionTest {

    private final DefaultErrorAttributes errors = new DefaultErrorAttributes();
    private final FailureReasonConvention convention = new FailureReasonConvention(errors);
    private final MockHttpServletRequest request = new MockHttpServletRequest("POST", "/x");
    private final MockHttpServletResponse response = new MockHttpServletResponse();
    private final ServerRequestObservationContext context =
            new ServerRequestObservationContext(request, response);

    private String reason() {
        return convention.getLowCardinalityKeyValues(context).stream()
                .filter(tag -> "reason".equals(tag.getKey()))
                .findFirst()
                .orElseThrow()
                .getValue();
    }

    @Test
    void everyRequestHasAReasonSoTheTagsNeverDiffer() {
        assertEquals("none", reason());
        context.setResponse(null);
        assertEquals("none", reason());
    }

    @Test
    void aHandledExceptionDecidesOverTheStatus() {
        response.setStatus(500);
        errors.resolveException(
                request,
                response,
                null,
                ExceptionUtils.createPdfCorruptedException("x", new IOException("x")));
        assertEquals("damaged", reason());
    }

    @Test
    void anUnknownExceptionLeavesItToTheStatus() {
        errors.resolveException(request, response, null, new IllegalStateException("x"));
        response.setStatus(404);
        assertEquals("not_found", reason());
        response.setStatus(500);
        assertEquals("error", reason());
    }

    @Test
    void aReasonLeftOnTheRequestWins() {
        response.setStatus(500);
        request.setAttribute(FailureReason.REQUEST_ATTRIBUTE, FailureReason.TIMEOUT);
        assertEquals("timeout", reason());
    }
}
