package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.SecurityContext;

public interface SecurityContextRepository {

    /** The stored context, or null when there is none. */
    SecurityContext loadContext(HttpServletRequest request);

    void saveContext(
            SecurityContext context, HttpServletRequest request, HttpServletResponse response);

    boolean containsContext(HttpServletRequest request);
}
