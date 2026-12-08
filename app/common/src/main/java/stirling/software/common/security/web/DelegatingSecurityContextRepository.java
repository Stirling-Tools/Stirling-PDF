package stirling.software.common.security.web;

import java.util.List;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.SecurityContext;

public class DelegatingSecurityContextRepository implements SecurityContextRepository {

    private final List<SecurityContextRepository> delegates;

    public DelegatingSecurityContextRepository(SecurityContextRepository... delegates) {
        this.delegates = List.of(delegates);
    }

    @Override
    public SecurityContext loadContext(HttpServletRequest request) {
        for (SecurityContextRepository d : delegates) {
            SecurityContext c = d.loadContext(request);
            if (c != null) {
                return c;
            }
        }
        return null;
    }

    @Override
    public void saveContext(
            SecurityContext context, HttpServletRequest request, HttpServletResponse response) {
        for (SecurityContextRepository d : delegates) {
            d.saveContext(context, request, response);
        }
    }

    @Override
    public boolean containsContext(HttpServletRequest request) {
        return delegates.stream().anyMatch(d -> d.containsContext(request));
    }
}
