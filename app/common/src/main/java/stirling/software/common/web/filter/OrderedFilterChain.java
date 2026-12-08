package stirling.software.common.web.filter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import jakarta.enterprise.inject.Any;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.annotation.WebFilter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.Ordered;
import stirling.software.common.web.ContextPath;
import stirling.software.common.web.mvc.HandlerInterceptorBridge;

/**
 * The only registered servlet filter. Runs every CDI bean implementing {@link Filter} in {@link
 * Ordered} order, as Spring Boot registered {@code @Component} filters, then completes MVC
 * interceptors around the dispatch.
 */
@Slf4j
@WebFilter(
        urlPatterns = "/*",
        asyncSupported = true,
        filterName = "stirlingFilterChain",
        dispatcherTypes = {DispatcherType.REQUEST, DispatcherType.ASYNC, DispatcherType.ERROR})
public class OrderedFilterChain implements Filter {

    @Inject @Any Instance<Filter> beans;

    private volatile List<Filter> ordered;

    List<Filter> filters() {
        List<Filter> list = ordered;
        if (list == null) {
            synchronized (this) {
                list = ordered;
                if (list == null) {
                    list = new ArrayList<>();
                    // Only app filters: Quarkus registers its own Filter beans (metrics) itself
                    for (Instance.Handle<Filter> h : beans.handles()) {
                        Class<?> type = h.getBean().getBeanClass();
                        if (type.getName().startsWith("stirling.software.")
                                && !OrderedFilterChain.class.isAssignableFrom(type)) {
                            list.add(h.get());
                        }
                    }
                    list.sort(Comparator.comparingInt(Ordered::of));
                    log.debug(
                            "Servlet filter order: {}",
                            list.stream().map(f -> f.getClass().getSimpleName()).toList());
                    ordered = list = List.copyOf(list);
                }
            }
        }
        return list;
    }

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        List<Filter> list = filters();
        String prefix = ContextPath.get();
        if (!prefix.isEmpty()
                && request instanceof HttpServletRequest http
                && !(request instanceof ContextPathRequest)) {
            request = new ContextPathRequest(http, prefix);
        }
        new FilterChain() {
            int index;

            @Override
            public void doFilter(ServletRequest req, ServletResponse res)
                    throws IOException, ServletException {
                if (index < list.size()) {
                    list.get(index++).doFilter(req, res, this);
                } else if (req instanceof HttpServletRequest hreq
                        && res instanceof HttpServletResponse hres) {
                    if (hreq.getDispatcherType() == DispatcherType.REQUEST
                            && StaticResourceRouting.forwardIfStatic(hreq, hres)) {
                        return;
                    }
                    HandlerInterceptorBridge.dispatch(hreq, hres, chain);
                } else {
                    chain.doFilter(req, res);
                }
            }
        }.doFilter(request, response);
    }
}
