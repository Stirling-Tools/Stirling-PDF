package stirling.software.common.web;

/** Ends the request with the given status and optional reason. */
public class ResponseStatusException extends RuntimeException {

    private final HttpStatusCode status;
    private final String reason;

    public ResponseStatusException(HttpStatusCode status) {
        this(status, null, null);
    }

    public ResponseStatusException(HttpStatusCode status, String reason) {
        this(status, reason, null);
    }

    public ResponseStatusException(int status, String reason, Throwable cause) {
        this(HttpStatusCode.valueOf(status), reason, cause);
    }

    public ResponseStatusException(HttpStatusCode status, String reason, Throwable cause) {
        super(null, cause);
        this.status = status;
        this.reason = reason;
    }

    public HttpStatusCode getStatusCode() {
        return status;
    }

    public String getReason() {
        return reason;
    }

    @Override
    public String getMessage() {
        return status + (reason != null ? " \"" + reason + "\"" : "");
    }
}
