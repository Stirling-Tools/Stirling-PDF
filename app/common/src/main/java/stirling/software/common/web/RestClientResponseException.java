package stirling.software.common.web;

import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;

/** Non-2xx reply from an HTTP call, carrying status, headers and the raw body. */
public class RestClientResponseException extends RuntimeException {

    private final HttpStatusCode statusCode;
    private final String statusText;
    private final HttpHeaders responseHeaders;
    private final byte[] responseBody;
    private final Charset responseCharset;

    public RestClientResponseException(
            String message,
            HttpStatusCode statusCode,
            String statusText,
            HttpHeaders headers,
            byte[] body,
            Charset charset) {
        super(message);
        this.statusCode = statusCode;
        this.statusText = statusText;
        this.responseHeaders = headers == null ? HttpHeaders.EMPTY : headers;
        this.responseBody = body == null ? new byte[0] : body;
        this.responseCharset = charset;
    }

    public HttpStatusCode getStatusCode() {
        return statusCode;
    }

    @Deprecated
    public int getRawStatusCode() {
        return statusCode.value();
    }

    public String getStatusText() {
        return statusText;
    }

    public HttpHeaders getResponseHeaders() {
        return responseHeaders;
    }

    public byte[] getResponseBodyAsByteArray() {
        return responseBody;
    }

    public String getResponseBodyAsString() {
        return getResponseBodyAsString(StandardCharsets.UTF_8);
    }

    public String getResponseBodyAsString(Charset fallback) {
        return new String(responseBody, responseCharset != null ? responseCharset : fallback);
    }

    static String message(HttpStatusCode status, String statusText, byte[] body, Charset cs) {
        String base = status.value() + " " + (statusText == null ? "" : statusText);
        if (body == null || body.length == 0) {
            return base.trim();
        }
        String text = new String(body, cs != null ? cs : StandardCharsets.UTF_8);
        return base
                + ": \""
                + (text.length() > 200 ? text.substring(0, 200) + "... " : text)
                + "\"";
    }
}
