package stirling.software.common.web;

/** Thread-bound access to the current servlet request; set by {@code RequestContextFilter}. */
public final class RequestContextHolder {

    private static final ThreadLocal<ServletRequestAttributes> ATTRIBUTES = new ThreadLocal<>();

    private RequestContextHolder() {}

    public static ServletRequestAttributes getRequestAttributes() {
        return ATTRIBUTES.get();
    }

    public static ServletRequestAttributes currentRequestAttributes() {
        ServletRequestAttributes attributes = ATTRIBUTES.get();
        if (attributes == null) {
            throw new IllegalStateException("No thread-bound request found");
        }
        return attributes;
    }

    public static void setRequestAttributes(ServletRequestAttributes attributes) {
        if (attributes == null) {
            ATTRIBUTES.remove();
        } else {
            ATTRIBUTES.set(attributes);
        }
    }

    public static void resetRequestAttributes() {
        ATTRIBUTES.remove();
    }
}
