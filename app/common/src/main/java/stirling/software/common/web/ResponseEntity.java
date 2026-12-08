package stirling.software.common.web;

import java.net.URI;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Consumer;

/**
 * Status, headers and body returned from a resource method. {@link ResponseEntityFilter} turns it
 * into the real HTTP response, so resource methods and their tests keep one fluent API.
 */
public class ResponseEntity<T> {

    private final T body;
    private final HttpHeaders headers;
    private final HttpStatusCode status;

    public ResponseEntity(HttpStatusCode status) {
        this(null, null, status);
    }

    public ResponseEntity(T body, HttpStatusCode status) {
        this(body, null, status);
    }

    public ResponseEntity(Map<String, java.util.List<String>> headers, HttpStatusCode status) {
        this(null, headers, status);
    }

    public ResponseEntity(T body, Map<String, java.util.List<String>> headers, int status) {
        this(body, headers, HttpStatusCode.valueOf(status));
    }

    public ResponseEntity(
            T body, Map<String, java.util.List<String>> headers, HttpStatusCode status) {
        this.body = body;
        this.headers =
                HttpHeaders.readOnly(
                        headers instanceof HttpHeaders h
                                ? new HttpHeaders(h)
                                : headers == null ? new HttpHeaders() : new HttpHeaders(headers));
        this.status = Objects.requireNonNull(status, "status");
    }

    public T getBody() {
        return body;
    }

    public boolean hasBody() {
        return body != null;
    }

    public HttpHeaders getHeaders() {
        return headers;
    }

    public HttpStatusCode getStatusCode() {
        return status;
    }

    public int getStatusCodeValue() {
        return status.value();
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof ResponseEntity<?> r
                && status.value() == r.status.value()
                && Objects.equals(body, r.body)
                && headers.equals(r.headers);
    }

    @Override
    public int hashCode() {
        return Objects.hash(status.value(), body, headers);
    }

    @Override
    public String toString() {
        return "<" + status + "," + body + "," + headers + ">";
    }

    public static BodyBuilder status(HttpStatusCode status) {
        return new DefaultBuilder(status);
    }

    public static BodyBuilder status(int status) {
        return new DefaultBuilder(HttpStatusCode.valueOf(status));
    }

    public static BodyBuilder ok() {
        return status(HttpStatus.OK);
    }

    public static <T> ResponseEntity<T> ok(T body) {
        return ok().body(body);
    }

    public static <T> ResponseEntity<T> of(Optional<T> body) {
        return body.map(ResponseEntity::ok).orElseGet(() -> notFound().build());
    }

    public static BodyBuilder created(URI location) {
        return status(HttpStatus.CREATED).location(location);
    }

    public static BodyBuilder accepted() {
        return status(HttpStatus.ACCEPTED);
    }

    public static HeadersBuilder<?> noContent() {
        return status(HttpStatus.NO_CONTENT);
    }

    public static BodyBuilder badRequest() {
        return status(HttpStatus.BAD_REQUEST);
    }

    public static HeadersBuilder<?> notFound() {
        return status(HttpStatus.NOT_FOUND);
    }

    public static BodyBuilder unprocessableEntity() {
        return status(HttpStatus.UNPROCESSABLE_CONTENT);
    }

    public static BodyBuilder internalServerError() {
        return status(HttpStatus.INTERNAL_SERVER_ERROR);
    }

    /** Builder for a response without a body. */
    public interface HeadersBuilder<B extends HeadersBuilder<B>> {
        B header(String name, String... values);

        B headers(HttpHeaders headers);

        B headers(Consumer<HttpHeaders> consumer);

        B allow(String... methods);

        B eTag(String etag);

        B lastModified(long epochMillis);

        B lastModified(Instant instant);

        B lastModified(ZonedDateTime time);

        B location(URI location);

        B cacheControl(String cacheControl);

        default B cacheControl(CacheControl cacheControl) {
            return cacheControl(cacheControl.getHeaderValue());
        }

        <T> ResponseEntity<T> build();
    }

    /** Builder for a response with a body. */
    public interface BodyBuilder extends HeadersBuilder<BodyBuilder> {
        BodyBuilder contentLength(long length);

        BodyBuilder contentType(MediaType mediaType);

        <T> ResponseEntity<T> body(T body);
    }

    private static final class DefaultBuilder implements BodyBuilder {
        private final HttpStatusCode status;
        private final HttpHeaders headers = new HttpHeaders();

        DefaultBuilder(HttpStatusCode status) {
            this.status = status;
        }

        @Override
        public BodyBuilder header(String name, String... values) {
            if (values != null) {
                for (String value : values) {
                    headers.add(name, value);
                }
            }
            return this;
        }

        @Override
        public BodyBuilder headers(HttpHeaders other) {
            if (other != null) {
                other.forEach((k, v) -> headers.put(k, v));
            }
            return this;
        }

        @Override
        public BodyBuilder headers(Consumer<HttpHeaders> consumer) {
            consumer.accept(headers);
            return this;
        }

        @Override
        public BodyBuilder allow(String... methods) {
            headers.set("Allow", String.join(",", methods));
            return this;
        }

        @Override
        public BodyBuilder eTag(String etag) {
            if (etag != null) {
                headers.setETag(etag);
            }
            return this;
        }

        @Override
        public BodyBuilder lastModified(long epochMillis) {
            headers.setLastModified(epochMillis);
            return this;
        }

        @Override
        public BodyBuilder lastModified(Instant instant) {
            headers.setLastModified(instant);
            return this;
        }

        @Override
        public BodyBuilder lastModified(ZonedDateTime time) {
            headers.setLastModified(time);
            return this;
        }

        @Override
        public BodyBuilder location(URI location) {
            headers.setLocation(location);
            return this;
        }

        @Override
        public BodyBuilder cacheControl(String cacheControl) {
            headers.setCacheControl(cacheControl);
            return this;
        }

        @Override
        public BodyBuilder contentLength(long length) {
            headers.setContentLength(length);
            return this;
        }

        @Override
        public BodyBuilder contentType(MediaType mediaType) {
            headers.setContentType(mediaType);
            return this;
        }

        @Override
        public <T> ResponseEntity<T> build() {
            return body(null);
        }

        @Override
        public <T> ResponseEntity<T> body(T body) {
            return new ResponseEntity<>(body, headers, status);
        }
    }
}
