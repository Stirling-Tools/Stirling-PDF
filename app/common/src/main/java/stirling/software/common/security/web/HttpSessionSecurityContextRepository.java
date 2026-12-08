package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

import stirling.software.common.security.AnonymousAuthenticationToken;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.SecurityContext;

/** Stores an authenticated context in the HTTP session under Spring's attribute name. */
public class HttpSessionSecurityContextRepository implements SecurityContextRepository {

    public static final String SPRING_SECURITY_CONTEXT_KEY = "SPRING_SECURITY_CONTEXT";

    @Override
    public SecurityContext loadContext(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session == null) {
            return null;
        }
        return session.getAttribute(SPRING_SECURITY_CONTEXT_KEY) instanceof SecurityContext c
                ? c
                : null;
    }

    @Override
    public void saveContext(
            SecurityContext context, HttpServletRequest request, HttpServletResponse response) {
        Authentication auth = context == null ? null : context.getAuthentication();
        if (auth == null || auth instanceof AnonymousAuthenticationToken) {
            HttpSession session = request.getSession(false);
            if (session != null) {
                session.removeAttribute(SPRING_SECURITY_CONTEXT_KEY);
            }
            return;
        }
        if (!response.isCommitted()) {
            request.getSession(true).setAttribute(SPRING_SECURITY_CONTEXT_KEY, context);
        } else {
            HttpSession session = request.getSession(false);
            if (session != null) {
                session.setAttribute(SPRING_SECURITY_CONTEXT_KEY, context);
            }
        }
    }

    @Override
    public boolean containsContext(HttpServletRequest request) {
        return loadContext(request) != null;
    }
}
