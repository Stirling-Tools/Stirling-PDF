package stirling.software.common.web.error;

/** The request body could not be read or parsed. */
public class HttpMessageNotReadableException extends RuntimeException {

    public HttpMessageNotReadableException(String message, Throwable cause) {
        super(message, cause);
    }
}
