package stirling.software.common.web;

import java.io.IOException;
import java.io.OutputStream;
import java.lang.annotation.Annotation;
import java.lang.reflect.Type;

import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.ext.MessageBodyWriter;
import jakarta.ws.rs.ext.Provider;

/** Writes a {@link StreamingResponseBody} directly to the response stream. */
@Provider
@Produces("*/*")
public class StreamingResponseBodyWriter implements MessageBodyWriter<StreamingResponseBody> {

    @Override
    public boolean isWriteable(
            Class<?> type, Type genericType, Annotation[] annotations, MediaType mediaType) {
        return StreamingResponseBody.class.isAssignableFrom(type);
    }

    @Override
    public void writeTo(
            StreamingResponseBody body,
            Class<?> type,
            Type genericType,
            Annotation[] annotations,
            MediaType mediaType,
            MultivaluedMap<String, Object> httpHeaders,
            OutputStream entityStream)
            throws IOException {
        body.writeTo(entityStream);
    }
}
