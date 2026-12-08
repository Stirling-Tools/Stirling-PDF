package stirling.software.common.web.filter;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;

/** Puts the public context path back on a rerouted request, as Spring's servlet container did. */
final class ContextPathRequest extends HttpServletRequestWrapper {

    private final String prefix;

    ContextPathRequest(HttpServletRequest request, String prefix) {
        super(request);
        this.prefix = prefix;
    }

    @Override
    public String getContextPath() {
        return prefix;
    }

    @Override
    public String getRequestURI() {
        return prefix + super.getRequestURI();
    }

    @Override
    public StringBuffer getRequestURL() {
        StringBuffer url = super.getRequestURL();
        String uri = super.getRequestURI();
        int at = url.lastIndexOf(uri);
        if (at >= 0) {
            url.insert(at, prefix);
        }
        return url;
    }
}
