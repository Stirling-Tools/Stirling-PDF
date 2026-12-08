package stirling.software.common.web;

import java.net.URI;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.ws.rs.core.Response;

/**
 * Turns the return value of a ported Spring {@code @ExceptionHandler} into a JAX-RS response for
 * the generated {@code @ServerExceptionMapper}; {@link ResponseEntityFilter} then unwraps it.
 */
public final class ExceptionResponses {

    private static final String PROBLEM_JSON = "application/problem+json";

    private ExceptionResponses() {}

    public static Response toResponse(Object body) {
        return toResponse(body, 200);
    }

    /** {@code defaultStatus} applies to plain bodies, as Spring's {@code @ResponseStatus} did. */
    public static Response toResponse(Object body, int defaultStatus) {
        if (body instanceof Response response) {
            return response;
        }
        if (body instanceof ResponseEntity<?> entity) {
            if (entity.getBody() instanceof ProblemDetail problem) {
                fillInstance(problem);
            }
            Response.ResponseBuilder builder =
                    Response.status(entity.getStatusCodeValue()).entity(entity);
            if (entity.getBody() instanceof ProblemDetail
                    && !entity.getHeaders().containsKey(HttpHeaders.CONTENT_TYPE)) {
                builder.type(PROBLEM_JSON);
            }
            return builder.build();
        }
        if (body instanceof ProblemDetail problem) {
            fillInstance(problem);
            int status = problem.getStatus() > 0 ? problem.getStatus() : defaultStatus;
            return Response.status(status).type(PROBLEM_JSON).entity(problem).build();
        }
        if (body == null) {
            return Response.status(defaultStatus).build();
        }
        return Response.status(defaultStatus).entity(body).build();
    }

    // Spring's HttpEntityMethodProcessor defaulted a ProblemDetail's instance to the request URI
    static void fillInstance(ProblemDetail problem) {
        if (problem.getInstance() != null) {
            return;
        }
        HttpServletRequest request = currentRequest();
        String uri = request == null ? null : request.getRequestURI();
        if (uri == null) {
            return;
        }
        try {
            problem.setInstance(URI.create(uri));
        } catch (IllegalArgumentException e) {
            // A raw URI that is not a valid java.net.URI just leaves instance unset
        }
    }

    public static HttpServletRequest currentRequest() {
        ServletRequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        return attributes == null ? null : attributes.getRequest();
    }

    public static HttpServletResponse currentResponse() {
        ServletRequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        return attributes == null ? null : attributes.getResponse();
    }
}
