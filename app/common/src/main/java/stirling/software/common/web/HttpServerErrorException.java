package stirling.software.common.web;

import java.nio.charset.Charset;

/** 5xx reply from an HTTP call. */
public class HttpServerErrorException extends HttpStatusCodeException {

    public HttpServerErrorException(
            HttpStatusCode status,
            String statusText,
            HttpHeaders headers,
            byte[] body,
            Charset cs) {
        super(status, statusText, headers, body, cs);
    }

    public HttpServerErrorException(HttpStatusCode status) {
        this(status, null, null, null, null);
    }

    public static HttpServerErrorException create(
            HttpStatusCode status,
            String statusText,
            HttpHeaders headers,
            byte[] body,
            Charset cs) {
        return new HttpServerErrorException(status, statusText, headers, body, cs);
    }
}
