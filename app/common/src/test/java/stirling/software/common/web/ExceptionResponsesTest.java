package stirling.software.common.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.net.URI;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.ws.rs.core.Response;

class ExceptionResponsesTest {

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    private static void bindRequest(String uri) {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getRequestURI()).thenReturn(uri);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @Test
    void problemDetailGetsRequestUriAsInstance() {
        bindRequest("/api/v1/general/rotate-pdf");
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "bad");

        Response response = ExceptionResponses.toResponse(problem, 500);

        assertThat(response.getStatus()).isEqualTo(400);
        assertThat(problem.getInstance()).isEqualTo(URI.create("/api/v1/general/rotate-pdf"));
    }

    @Test
    void responseEntityProblemDetailGetsInstance() {
        bindRequest("/api/v1/x");
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "missing");

        Response response =
                ExceptionResponses.toResponse(
                        ResponseEntity.status(HttpStatus.NOT_FOUND).body(problem), 200);

        assertThat(response.getStatus()).isEqualTo(404);
        assertThat(problem.getInstance()).isEqualTo(URI.create("/api/v1/x"));
    }

    @Test
    void existingInstanceIsKept() {
        bindRequest("/api/v1/x");
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "bad");
        problem.setInstance(URI.create("/custom"));

        ExceptionResponses.toResponse(problem, 500);

        assertThat(problem.getInstance()).isEqualTo(URI.create("/custom"));
    }

    @Test
    void noRequestLeavesInstanceUnset() {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "bad");

        ExceptionResponses.toResponse(problem, 500);

        assertThat(problem.getInstance()).isNull();
    }

    @Test
    void invalidUriLeavesInstanceUnset() {
        bindRequest("/api/v1/a b|c");
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "bad");

        Response response = ExceptionResponses.toResponse(problem, 500);

        assertThat(response.getStatus()).isEqualTo(400);
        assertThat(problem.getInstance()).isNull();
    }
}
