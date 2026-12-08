package stirling.software.common.security.web;

import java.io.IOException;
import java.util.Locale;
import java.util.Set;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletResponseWrapper;

/**
 * Spring Security's default response headers. Written before the chain; an application-set
 * Cache-Control, Expires or Pragma drops the no-cache trio, as Spring skipped it then.
 */
public class HeaderWriterFilter implements Filter {

    public enum FrameOptions {
        DENY,
        SAMEORIGIN,
        DISABLED
    }

    private static final Set<String> CACHE_HEADERS = Set.of("cache-control", "expires", "pragma");

    private final FrameOptions frameOptions;

    public HeaderWriterFilter(FrameOptions frameOptions) {
        this.frameOptions = frameOptions;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        setIfAbsent(response, "X-Content-Type-Options", "nosniff");
        setIfAbsent(response, "X-XSS-Protection", "0");
        boolean cacheDefaults =
                !response.containsHeader("Cache-Control")
                        && !response.containsHeader("Expires")
                        && !response.containsHeader("Pragma");
        if (cacheDefaults) {
            response.setHeader("Cache-Control", "no-cache, no-store, max-age=0, must-revalidate");
            response.setHeader("Pragma", "no-cache");
            response.setHeader("Expires", "0");
        }
        if (request.isSecure()) {
            setIfAbsent(
                    response, "Strict-Transport-Security", "max-age=31536000 ; includeSubDomains");
        }
        if (frameOptions != FrameOptions.DISABLED) {
            setIfAbsent(response, "X-Frame-Options", frameOptions.name());
        }
        chain.doFilter(request, cacheDefaults ? new CacheAwareResponse(response) : response);
    }

    private static void setIfAbsent(HttpServletResponse response, String name, String value) {
        if (!response.containsHeader(name)) {
            response.setHeader(name, value);
        }
    }

    private static final class CacheAwareResponse extends HttpServletResponseWrapper {
        private boolean defaultsDropped;

        CacheAwareResponse(HttpServletResponse response) {
            super(response);
        }

        private void dropDefaults(String name) {
            if (!defaultsDropped && CACHE_HEADERS.contains(name.toLowerCase(Locale.ROOT))) {
                defaultsDropped = true;
                super.setHeader("Cache-Control", null);
                super.setHeader("Pragma", null);
                super.setHeader("Expires", null);
            }
        }

        @Override
        public void setHeader(String name, String value) {
            dropDefaults(name);
            super.setHeader(name, value);
        }

        @Override
        public void addHeader(String name, String value) {
            dropDefaults(name);
            super.addHeader(name, value);
        }

        @Override
        public void setDateHeader(String name, long date) {
            dropDefaults(name);
            super.setDateHeader(name, date);
        }

        @Override
        public void addDateHeader(String name, long date) {
            dropDefaults(name);
            super.addDateHeader(name, date);
        }

        @Override
        public void setStatus(int sc) {
            if (sc == SC_NOT_MODIFIED && !defaultsDropped) {
                dropDefaults("Cache-Control");
            }
            super.setStatus(sc);
        }
    }
}
