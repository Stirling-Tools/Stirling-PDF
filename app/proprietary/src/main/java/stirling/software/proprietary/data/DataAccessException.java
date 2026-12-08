package stirling.software.proprietary.data;

/** Root of the data-access exceptions repositories and {@link JdbcTemplate} translate to. */
public abstract class DataAccessException extends RuntimeException {
    protected DataAccessException(String message) {
        super(message);
    }

    protected DataAccessException(String message, Throwable cause) {
        super(message, cause);
    }

    /** The innermost cause, or this exception when there is none. */
    public Throwable getMostSpecificCause() {
        Throwable t = this;
        while (t.getCause() != null && t.getCause() != t) {
            t = t.getCause();
        }
        return t;
    }

    public Throwable getRootCause() {
        Throwable root = getMostSpecificCause();
        return root == this ? null : root;
    }
}
