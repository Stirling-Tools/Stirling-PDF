package stirling.software.common.security.web;

import java.io.IOException;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;

/** Loads the stored context into the thread before the chain and clears it after. */
public class SecurityContextHolderFilter implements Filter {

    private final SecurityContextRepository repository;

    public SecurityContextHolderFilter(SecurityContextRepository repository) {
        this.repository = repository;
    }

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        SecurityContext loaded = repository.loadContext((HttpServletRequest) request);
        try {
            if (loaded != null) {
                SecurityContextHolder.setContext(loaded);
            }
            chain.doFilter(request, response);
        } finally {
            SecurityContextHolder.clearContext();
        }
    }
}
