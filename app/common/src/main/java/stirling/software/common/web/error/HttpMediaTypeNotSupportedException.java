package stirling.software.common.web.error;

import java.util.List;

import stirling.software.common.web.MediaType;

/** 415 for a request body type no endpoint consumes. */
public class HttpMediaTypeNotSupportedException extends RuntimeException {

    private final MediaType contentType;
    private final List<MediaType> supportedMediaTypes;

    public HttpMediaTypeNotSupportedException(
            MediaType contentType, List<MediaType> supportedMediaTypes) {
        super("Content-Type '" + contentType + "' is not supported");
        this.contentType = contentType;
        this.supportedMediaTypes = List.copyOf(supportedMediaTypes);
    }

    public MediaType getContentType() {
        return contentType;
    }

    public List<MediaType> getSupportedMediaTypes() {
        return supportedMediaTypes;
    }
}
