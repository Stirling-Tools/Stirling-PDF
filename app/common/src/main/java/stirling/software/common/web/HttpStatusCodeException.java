package stirling.software.common.web;

import java.nio.charset.Charset;

/** {@link RestClientResponseException} for a 4xx or 5xx status. */
public abstract class HttpStatusCodeException extends RestClientResponseException {

    protected HttpStatusCodeException(
            HttpStatusCode status,
            String statusText,
            HttpHeaders headers,
            byte[] body,
            Charset cs) {
        super(message(status, statusText, body, cs), status, statusText, headers, body, cs);
    }

    /** Builds the client or server subtype matching {@code status}. */
    public static HttpStatusCodeException of(
            HttpStatusCode status,
            String statusText,
            HttpHeaders headers,
            byte[] body,
            Charset cs) {
        return status.is5xxServerError()
                ? HttpServerErrorException.create(status, statusText, headers, body, cs)
                : HttpClientErrorException.create(status, statusText, headers, body, cs);
    }
}
