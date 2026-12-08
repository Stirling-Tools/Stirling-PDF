package stirling.software.common.web.error;

/** No endpoint matched the request. */
public class NoHandlerFoundException extends RuntimeException {

    private final String httpMethod;
    private final String requestURL;

    public NoHandlerFoundException(String httpMethod, String requestURL) {
        super("No endpoint " + httpMethod + " " + requestURL + ".");
        this.httpMethod = httpMethod;
        this.requestURL = requestURL;
    }

    public String getHttpMethod() {
        return httpMethod;
    }

    public String getRequestURL() {
        return requestURL;
    }
}
