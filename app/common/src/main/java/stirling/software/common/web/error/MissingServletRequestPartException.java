package stirling.software.common.web.error;

/** A required multipart part was absent (Spring's exception of the same name). */
public class MissingServletRequestPartException extends RuntimeException {

    private final String requestPartName;

    public MissingServletRequestPartException(String requestPartName) {
        super("Required part '" + requestPartName + "' is not present.");
        this.requestPartName = requestPartName;
    }

    public String getRequestPartName() {
        return requestPartName;
    }
}
