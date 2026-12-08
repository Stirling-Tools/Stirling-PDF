package stirling.software.common.web.error;

import java.util.List;

/** 405, built from JAX-RS's NotAllowedException and its Allow header. */
public class HttpRequestMethodNotSupportedException extends RuntimeException {

    private final String method;
    private final List<String> supportedMethods;

    public HttpRequestMethodNotSupportedException(String method, List<String> supportedMethods) {
        super("Request method '" + method + "' is not supported");
        this.method = method;
        this.supportedMethods = List.copyOf(supportedMethods);
    }

    public String getMethod() {
        return method;
    }

    public String[] getSupportedMethods() {
        return supportedMethods.toArray(String[]::new);
    }
}
