package stirling.software.common.security.web;

import java.util.List;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;

/**
 * One Spring-style security filter chain. {@link FilterChainProxy} runs the first chain, by
 * ascending {@link #order()}, whose matcher accepts the request.
 */
public interface SecurityFilterChain {

    int order();

    boolean matches(HttpServletRequest request);

    List<Filter> getFilters();
}
