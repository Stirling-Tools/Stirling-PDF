package stirling.software.proprietary.security.controller.api;

import java.net.URI;

import org.jboss.resteasy.reactive.server.ServerExceptionMapper;

import io.quarkus.security.ForbiddenException;
import io.quarkus.security.UnauthorizedException;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.ws.rs.Priorities;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;

import stirling.software.common.annotations.Order;
import stirling.software.common.annotations.Ordered;
import stirling.software.common.security.AccessDeniedException;
import stirling.software.common.web.ExceptionResponses;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ProblemDetail;

@ApplicationScoped
@Order(Ordered.HIGHEST_PRECEDENCE)
public class SecurityExceptionHandler {

    public ProblemDetail accessDenied(AccessDeniedException exception) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "Access denied");
    }

    @ServerExceptionMapper(value = AccessDeniedException.class, priority = Priorities.USER - 1000)
    public Response accessDeniedMapping(AccessDeniedException e, UriInfo uriInfo) {
        return problem(accessDenied(e), uriInfo);
    }

    // @RolesAllowed / @PreAuthorize denials: Spring's advice answered these, anonymous or not.
    @ServerExceptionMapper(value = ForbiddenException.class, priority = Priorities.USER - 1000)
    public Response forbiddenMapping(ForbiddenException e, UriInfo uriInfo) {
        return problem(accessDenied(null), uriInfo);
    }

    @ServerExceptionMapper(value = UnauthorizedException.class, priority = Priorities.USER - 1000)
    public Response unauthorizedMapping(UnauthorizedException e, UriInfo uriInfo) {
        return problem(accessDenied(null), uriInfo);
    }

    private static Response problem(ProblemDetail detail, UriInfo uriInfo) {
        if (detail.getInstance() == null) {
            detail.setInstance(requestPath(uriInfo));
        }
        return ExceptionResponses.toResponse(detail, 200);
    }

    // Spring filled instance with the raw request URI (context path included, no query).
    static URI requestPath(UriInfo uriInfo) {
        HttpServletRequest request = ExceptionResponses.currentRequest();
        try {
            if (request != null && request.getRequestURI() != null) {
                return URI.create(request.getRequestURI());
            }
            if (uriInfo != null && uriInfo.getRequestUri() != null) {
                return URI.create(uriInfo.getRequestUri().getRawPath());
            }
        } catch (IllegalArgumentException ignored) {
            // Unparseable path: omit instance rather than fail the error response.
        }
        return null;
    }
}
