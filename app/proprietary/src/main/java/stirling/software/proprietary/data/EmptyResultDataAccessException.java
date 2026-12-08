package stirling.software.proprietary.data;

/** A single-row query found no row. */
public class EmptyResultDataAccessException extends DataAccessException {
    private final int expectedSize;

    public EmptyResultDataAccessException(int expectedSize) {
        this("Incorrect result size: expected " + expectedSize + ", actual 0", expectedSize);
    }

    public EmptyResultDataAccessException(String message, int expectedSize) {
        super(message);
        this.expectedSize = expectedSize;
    }

    public int getExpectedSize() {
        return expectedSize;
    }

    public int getActualSize() {
        return 0;
    }
}
