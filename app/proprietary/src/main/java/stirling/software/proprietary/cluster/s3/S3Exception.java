package stirling.software.proprietary.cluster.s3;

/**
 * An S3 operation failed with a service error response. {@link #statusCode()} is the HTTP status
 * and {@link #errorCode()} the parsed S3 {@code <Code>} when the error body carried one (empty
 * otherwise, e.g. HEAD errors have no body).
 */
public class S3Exception extends RuntimeException {

    private final int statusCode;
    private final String errorCode;

    public S3Exception(int statusCode, String errorCode, String message) {
        super(message);
        this.statusCode = statusCode;
        this.errorCode = errorCode == null ? "" : errorCode;
    }

    public int statusCode() {
        return statusCode;
    }

    public String errorCode() {
        return errorCode;
    }

    /**
     * True when the object (or bucket-scoped HEAD) does not exist: HTTP 404 / NoSuchKey / NotFound.
     */
    public boolean isNotFound() {
        return statusCode == 404
                || errorCode.equals("NoSuchKey")
                || errorCode.equals("NotFound")
                || errorCode.equals("NoSuchBucket");
    }
}
