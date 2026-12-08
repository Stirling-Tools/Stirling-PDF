package stirling.software.common.web;

/** An HTTP status code, possibly one {@link HttpStatus} does not name. */
public interface HttpStatusCode {

    int value();

    default boolean is1xxInformational() {
        return value() / 100 == 1;
    }

    default boolean is2xxSuccessful() {
        return value() / 100 == 2;
    }

    default boolean is3xxRedirection() {
        return value() / 100 == 3;
    }

    default boolean is4xxClientError() {
        return value() / 100 == 4;
    }

    default boolean is5xxServerError() {
        return value() / 100 == 5;
    }

    default boolean isError() {
        return is4xxClientError() || is5xxServerError();
    }

    default boolean isSameCodeAs(HttpStatusCode other) {
        return other != null && value() == other.value();
    }

    /** Returns the {@link HttpStatus} constant when one exists, else a plain code. */
    static HttpStatusCode valueOf(int code) {
        HttpStatus status = HttpStatus.resolve(code);
        return status != null ? status : new RawHttpStatusCode(code);
    }

    /** Status code with no {@link HttpStatus} constant. */
    record RawHttpStatusCode(int value) implements HttpStatusCode {
        @Override
        public String toString() {
            return Integer.toString(value);
        }
    }
}
