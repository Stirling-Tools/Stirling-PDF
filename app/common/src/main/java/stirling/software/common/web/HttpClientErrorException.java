package stirling.software.common.web;

import java.nio.charset.Charset;

/** 4xx reply from an HTTP call. */
public class HttpClientErrorException extends HttpStatusCodeException {

    public HttpClientErrorException(
            HttpStatusCode status,
            String statusText,
            HttpHeaders headers,
            byte[] body,
            Charset cs) {
        super(status, statusText, headers, body, cs);
    }

    public HttpClientErrorException(HttpStatusCode status) {
        this(status, null, null, null, null);
    }

    public static HttpClientErrorException create(
            HttpStatusCode status,
            String statusText,
            HttpHeaders headers,
            byte[] body,
            Charset cs) {
        return new HttpClientErrorException(status, statusText, headers, body, cs);
    }
}
