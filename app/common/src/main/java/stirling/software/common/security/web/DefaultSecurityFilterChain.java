package stirling.software.common.security.web;

import java.util.List;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;

public record DefaultSecurityFilterChain(
        String name, int order, RequestMatcher matcher, List<Filter> filters)
        implements SecurityFilterChain {

    public DefaultSecurityFilterChain {
        filters = List.copyOf(filters);
    }

    @Override
    public boolean matches(HttpServletRequest request) {
        return matcher.matches(request);
    }

    @Override
    public List<Filter> getFilters() {
        return filters;
    }

    @Override
    public String toString() {
        return name + filters.stream().map(f -> f.getClass().getSimpleName()).toList();
    }
}
