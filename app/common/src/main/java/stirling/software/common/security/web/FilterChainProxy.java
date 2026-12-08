package stirling.software.common.security.web;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Any;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.Order;
import stirling.software.common.configuration.Conditions;
import stirling.software.common.security.SecurityContextHolder;

/**
 * Spring Security's {@code springSecurityFilterChain}: firewalls the request, runs the first
 * matching {@link SecurityFilterChain}, and always clears the thread's security context after.
 */
@Slf4j
@ApplicationScoped
@Order(-100) // SecurityProperties.DEFAULT_FILTER_ORDER
public class FilterChainProxy implements Filter {

    private static final String FILTER_APPLIED = FilterChainProxy.class.getName() + ".APPLIED";

    @Inject @Any Instance<SecurityFilterChainProvider> providers;
    @Inject @Any Instance<StrictHttpFirewall> firewalls;

    private volatile List<SecurityFilterChain> chains;

    List<SecurityFilterChain> chains() {
        List<SecurityFilterChain> local = chains;
        if (local == null) {
            synchronized (this) {
                local = chains;
                if (local == null) {
                    List<SecurityFilterChain> all = new ArrayList<>();
                    for (SecurityFilterChainProvider p : providers) {
                        if (Conditions.isActive(
                                stirling.software.common.util.Annotations.userClass(
                                        p.getClass()))) {
                            all.addAll(p.securityFilterChains());
                        }
                    }
                    all.sort(Comparator.comparingInt(SecurityFilterChain::order));
                    log.info("Security filter chains: {}", all);
                    chains = local = List.copyOf(all);
                }
            }
        }
        return local;
    }

    /** Drops the built chains, e.g. after settings that shape them change. */
    public void reset() {
        chains = null;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        if (!(req instanceof HttpServletRequest request)
                || !(res instanceof HttpServletResponse response)
                || request.getAttribute(FILTER_APPLIED) != null) {
            chain.doFilter(req, res);
            return;
        }
        request.setAttribute(FILTER_APPLIED, Boolean.TRUE);
        try {
            HttpServletRequest firewalled;
            try {
                StrictHttpFirewall firewall =
                        firewalls.isResolvable() ? firewalls.get() : new StrictHttpFirewall();
                firewalled = firewall.getFirewalledRequest(request);
            } catch (RequestRejectedException e) {
                log.debug("Rejecting request {}: {}", request.getRequestURI(), e.getMessage());
                response.sendError(HttpServletResponse.SC_BAD_REQUEST);
                return;
            }
            SecurityFilterChain selected = null;
            for (SecurityFilterChain c : chains()) {
                if (c.matches(firewalled)) {
                    selected = c;
                    break;
                }
            }
            if (selected == null || selected.getFilters().isEmpty()) {
                chain.doFilter(firewalled, response);
                return;
            }
            new VirtualFilterChain(chain, selected.getFilters()).doFilter(firewalled, response);
        } catch (RequestRejectedException e) {
            log.debug("Rejecting request {}: {}", request.getRequestURI(), e.getMessage());
            if (!response.isCommitted()) {
                response.sendError(HttpServletResponse.SC_BAD_REQUEST);
            }
        } finally {
            SecurityContextHolder.clearContext();
            request.removeAttribute(FILTER_APPLIED);
        }
    }

    private static final class VirtualFilterChain implements FilterChain {
        private final FilterChain original;
        private final List<Filter> filters;
        private int position;

        VirtualFilterChain(FilterChain original, List<Filter> filters) {
            this.original = original;
            this.filters = filters;
        }

        @Override
        public void doFilter(ServletRequest request, ServletResponse response)
                throws IOException, ServletException {
            if (position == filters.size()) {
                original.doFilter(request, response);
                return;
            }
            filters.get(position++).doFilter(request, response, this);
        }
    }
}
