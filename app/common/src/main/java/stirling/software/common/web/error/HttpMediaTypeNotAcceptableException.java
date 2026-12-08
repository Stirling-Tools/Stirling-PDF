package stirling.software.common.web.error;

import java.util.List;

import stirling.software.common.web.MediaType;

/** 406 when no producible type matches the Accept header. */
public class HttpMediaTypeNotAcceptableException extends RuntimeException {

    private final List<MediaType> supportedMediaTypes;

    public HttpMediaTypeNotAcceptableException(List<MediaType> supportedMediaTypes) {
        super("No acceptable representation");
        this.supportedMediaTypes = List.copyOf(supportedMediaTypes);
    }

    public List<MediaType> getSupportedMediaTypes() {
        return supportedMediaTypes;
    }
}
