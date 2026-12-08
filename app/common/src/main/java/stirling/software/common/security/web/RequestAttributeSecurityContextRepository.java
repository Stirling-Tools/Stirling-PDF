package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.SecurityContext;

/** Keeps the context for the rest of this request only (STATELESS chains). */
public class RequestAttributeSecurityContextRepository implements SecurityContextRepository {

    public static final String DEFAULT_REQUEST_ATTR_NAME =
            RequestAttributeSecurityContextRepository.class.getName() + ".SPRING_SECURITY_CONTEXT";

    @Override
    public SecurityContext loadContext(HttpServletRequest request) {
        return request.getAttribute(DEFAULT_REQUEST_ATTR_NAME) instanceof SecurityContext c
                ? c
                : null;
    }

    @Override
    public void saveContext(
            SecurityContext context, HttpServletRequest request, HttpServletResponse response) {
        request.setAttribute(DEFAULT_REQUEST_ATTR_NAME, context);
    }

    @Override
    public boolean containsContext(HttpServletRequest request) {
        return loadContext(request) != null;
    }
}
