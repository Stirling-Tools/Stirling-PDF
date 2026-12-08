package stirling.software.common.security.web;

import io.quarkus.security.ForbiddenException;
import io.quarkus.security.UnauthorizedException;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.ext.ExceptionMapper;
import jakarta.ws.rs.ext.Provider;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.security.AccessDeniedException;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.web.mvc.HandlerInterceptorBridge.CapturingResponse;

/**
 * Fallback for security exceptions thrown by endpoints: answers through the active chain's entry
 * point or access-denied handler. Proprietary's SecurityExceptionHandler outranks these with the
 * ProblemDetail Spring's advice returned for method-level denials.
 */
@Slf4j
public final class SecurityExceptionMappers {

    private SecurityExceptionMappers() {}

    static Response translate(
            HttpServletRequest request, HttpServletResponse response, RuntimeException e) {
        Object filter =
                request == null ? null : request.getAttribute(ExceptionTranslationFilter.ATTRIBUTE);
        if (!(filter instanceof ExceptionTranslationFilter translation)) {
            int status =
                    e instanceof AuthenticationException || e instanceof UnauthorizedException
                            ? 401
                            : 403;
            return Response.status(status).build();
        }
        CapturingResponse capture = new CapturingResponse(response);
        try {
            translation.handle(request, capture, e);
        } catch (Exception ex) {
            log.warn("Security exception translation failed", ex);
            return Response.status(403).build();
        }
        return capture.toResponse(request);
    }

    private static RuntimeException toSpring(RuntimeException e) {
        if (e instanceof UnauthorizedException) {
            return new stirling.software.common.security.InsufficientAuthenticationException(
                    "Full authentication is required to access this resource");
        }
        if (e instanceof ForbiddenException) {
            return new AccessDeniedException("Access Denied");
        }
        return e;
    }

    @Provider
    public static class AccessDenied implements ExceptionMapper<AccessDeniedException> {
        @Context HttpServletRequest request;
        @Context HttpServletResponse response;

        @Override
        public Response toResponse(AccessDeniedException e) {
            return translate(request, response, e);
        }
    }

    @Provider
    public static class Authentication implements ExceptionMapper<AuthenticationException> {
        @Context HttpServletRequest request;
        @Context HttpServletResponse response;

        @Override
        public Response toResponse(AuthenticationException e) {
            return translate(request, response, e);
        }
    }

    @Provider
    public static class QuarkusUnauthorized implements ExceptionMapper<UnauthorizedException> {
        @Context HttpServletRequest request;
        @Context HttpServletResponse response;

        @Override
        public Response toResponse(UnauthorizedException e) {
            return translate(request, response, toSpring(e));
        }
    }

    @Provider
    public static class QuarkusForbidden implements ExceptionMapper<ForbiddenException> {
        @Context HttpServletRequest request;
        @Context HttpServletResponse response;

        @Override
        public Response toResponse(ForbiddenException e) {
            return translate(request, response, toSpring(e));
        }
    }
}
