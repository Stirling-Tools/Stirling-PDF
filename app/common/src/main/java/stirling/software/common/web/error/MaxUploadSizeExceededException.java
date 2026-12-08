package stirling.software.common.web.error;

/** The upload exceeded the configured limit; {@code -1} when the limit is unknown. */
public class MaxUploadSizeExceededException extends RuntimeException {

    private final long maxUploadSize;

    public MaxUploadSizeExceededException(long maxUploadSize) {
        super(
                "Maximum upload size "
                        + (maxUploadSize >= 0 ? "of " + maxUploadSize + " bytes " : "")
                        + "exceeded");
        this.maxUploadSize = maxUploadSize;
    }

    public long getMaxUploadSize() {
        return maxUploadSize;
    }
}
