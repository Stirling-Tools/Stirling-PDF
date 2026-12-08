package stirling.software.common.web;

import java.io.IOException;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Servlet filter that runs once per request, skipping re-dispatches and opted-out requests. */
public abstract class OncePerRequestFilter implements Filter {

    private String alreadyFilteredAttribute() {
        return getClass().getName() + ".FILTERED";
    }

    @Override
    public final void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        if (!(req instanceof HttpServletRequest request)
                || !(res instanceof HttpServletResponse response)) {
            chain.doFilter(req, res);
            return;
        }
        String attribute = alreadyFilteredAttribute();
        boolean skip =
                request.getAttribute(attribute) != null
                        || (request.getDispatcherType() == DispatcherType.ERROR
                                && shouldNotFilterErrorDispatch())
                        || (request.getDispatcherType() == DispatcherType.ASYNC
                                && shouldNotFilterAsyncDispatch())
                        || shouldNotFilter(request);
        if (skip) {
            chain.doFilter(request, response);
            return;
        }
        request.setAttribute(attribute, Boolean.TRUE);
        try {
            doFilterInternal(request, response, chain);
        } finally {
            request.removeAttribute(attribute);
        }
    }

    protected boolean shouldNotFilter(HttpServletRequest request) throws ServletException {
        return false;
    }

    protected boolean shouldNotFilterAsyncDispatch() {
        return true;
    }

    protected boolean shouldNotFilterErrorDispatch() {
        return true;
    }

    protected abstract void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException;
}
