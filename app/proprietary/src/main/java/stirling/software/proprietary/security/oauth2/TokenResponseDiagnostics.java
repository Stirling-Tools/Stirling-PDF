package stirling.software.proprietary.security.oauth2;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import org.apache.hc.core5.http.EntityDetails;
import org.apache.hc.core5.http.Header;
import org.apache.hc.core5.http.HttpResponse;
import org.apache.hc.core5.http.HttpResponseInterceptor;
import org.apache.hc.core5.http.protocol.HttpContext;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpRequest;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.client.ClientHttpRequestExecution;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.ClientHttpResponse;

/** Records the raw token-endpoint reply and decoded body size so a failed exchange says why. */
final class TokenResponseDiagnostics
        implements ClientHttpRequestInterceptor, HttpResponseInterceptor {

    private static final Set<String> DECODABLE =
            Set.of("", "identity", "gzip", "x-gzip", "deflate");

    private final ThreadLocal<Exchange> current = new ThreadLocal<>();

    // Runs inside HttpClient before decoding strips Content-Encoding and Content-Length.
    @Override
    public void process(HttpResponse response, EntityDetails entity, HttpContext context) {
        current.set(new Exchange(response));
    }

    @Override
    public ClientHttpResponse intercept(
            HttpRequest request, byte[] body, ClientHttpRequestExecution execution)
            throws IOException {
        ClientHttpResponse response = execution.execute(request, body);
        Exchange exchange = current.get();
        return exchange == null ? response : new CountingResponse(response, exchange);
    }

    /** One line describing the last reply on this thread; never includes the body. */
    String describe() {
        Exchange exchange = current.get();
        if (exchange == null) {
            return "no HTTP response was received from the token endpoint";
        }
        String encoding = exchange.header(HttpHeaders.CONTENT_ENCODING);
        String length = exchange.header(HttpHeaders.CONTENT_LENGTH);
        StringBuilder line =
                new StringBuilder("status=")
                        .append(exchange.status)
                        .append(", Content-Type=")
                        .append(exchange.header(HttpHeaders.CONTENT_TYPE))
                        .append(", Content-Encoding=")
                        .append(encoding.isEmpty() ? "none" : encoding)
                        .append(", Content-Length=")
                        .append(length.isEmpty() ? "none" : length)
                        .append(", Transfer-Encoding=")
                        .append(exchange.header(HttpHeaders.TRANSFER_ENCODING))
                        .append(", decodedBytesRead=")
                        .append(exchange.bytesRead)
                        .append(", Server=")
                        .append(exchange.header(HttpHeaders.SERVER))
                        .append(", Via=")
                        .append(exchange.header(HttpHeaders.VIA));
        if (!DECODABLE.contains(encoding.toLowerCase(Locale.ROOT))) {
            line.append(". The IdP or a proxy in front of it compressed the reply with '")
                    .append(encoding)
                    .append("', which Stirling-PDF did not ask for");
        }
        // Content-Length is the encoded size, so only compare it when nothing was compressed. A
        // converter that gives up on bad JSON stops reading early, so the body must have ended.
        if (encoding.isEmpty()
                && !length.isEmpty()
                && exchange.bodyEnded
                && exchange.bytesRead < parse(length)) {
            line.append(". The body was cut short before Content-Length was reached");
        }
        return line.toString();
    }

    void clear() {
        current.remove();
    }

    private static long parse(String value) {
        try {
            return Long.parseLong(value);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static final class Exchange {
        private final int status;
        private final Map<String, String> headers = new HashMap<>();
        private long bytesRead;
        private boolean bodyEnded;

        // Copies headers now; HttpClient removes the encoding ones after decoding.
        private Exchange(HttpResponse raw) {
            this.status = raw.getCode();
            for (Header header : raw.getHeaders()) {
                headers.putIfAbsent(header.getName().toLowerCase(Locale.ROOT), header.getValue());
            }
        }

        private String header(String name) {
            String value = headers.get(name.toLowerCase(Locale.ROOT));
            return value == null ? "" : value.trim();
        }
    }

    private static final class CountingResponse implements ClientHttpResponse {
        private final ClientHttpResponse delegate;
        private final Exchange exchange;
        private InputStream body;

        private CountingResponse(ClientHttpResponse delegate, Exchange exchange) {
            this.delegate = delegate;
            this.exchange = exchange;
        }

        @Override
        public HttpStatusCode getStatusCode() throws IOException {
            return delegate.getStatusCode();
        }

        @Override
        public String getStatusText() throws IOException {
            return delegate.getStatusText();
        }

        @Override
        public HttpHeaders getHeaders() {
            return delegate.getHeaders();
        }

        @Override
        public InputStream getBody() throws IOException {
            if (body == null) {
                body = new CountingStream(delegate.getBody(), exchange);
            }
            return body;
        }

        @Override
        public void close() {
            delegate.close();
        }
    }

    private static final class CountingStream extends FilterInputStream {
        private final Exchange exchange;

        private CountingStream(InputStream in, Exchange exchange) {
            super(in);
            this.exchange = exchange;
        }

        @Override
        public int read() throws IOException {
            int value = track(super::read);
            if (value >= 0) {
                exchange.bytesRead++;
            }
            return value;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            int count = track(() -> super.read(buffer, offset, length));
            if (count > 0) {
                exchange.bytesRead += count;
            }
            return count;
        }

        // HttpClient throws on a premature end of a Content-Length body instead of returning -1.
        private int track(StreamRead read) throws IOException {
            try {
                int result = read.run();
                if (result < 0) {
                    exchange.bodyEnded = true;
                }
                return result;
            } catch (IOException e) {
                exchange.bodyEnded = true;
                throw e;
            }
        }
    }

    @FunctionalInterface
    private interface StreamRead {
        int run() throws IOException;
    }
}
