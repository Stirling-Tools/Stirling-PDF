package stirling.software.saas.test;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;

/** FilterChain that records the request and response it was called with. */
public class MockFilterChain implements FilterChain {

    private ServletRequest request;
    private ServletResponse response;

    @Override
    public void doFilter(ServletRequest request, ServletResponse response) {
        if (this.request != null) {
            throw new IllegalStateException("This FilterChain has already been called!");
        }
        this.request = request;
        this.response = response;
    }

    public ServletRequest getRequest() {
        return request;
    }

    public ServletResponse getResponse() {
        return response;
    }
}
