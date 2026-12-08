package stirling.software.common.web;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.annotation.Annotation;
import java.lang.reflect.Type;

import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.ext.MessageBodyWriter;
import jakarta.ws.rs.ext.Provider;

import stirling.software.common.io.Resource;

/** Streams a {@link Resource} body, or the byte range {@link ResponseEntityFilter} selected. */
@Provider
@Produces("*/*")
public class ResourceMessageBodyWriter implements MessageBodyWriter<Resource> {

    @Override
    public boolean isWriteable(
            Class<?> type, Type genericType, Annotation[] annotations, MediaType mediaType) {
        return Resource.class.isAssignableFrom(type);
    }

    @Override
    public long getSize(
            Resource resource,
            Class<?> type,
            Type genericType,
            Annotation[] annotations,
            MediaType mediaType) {
        if (resource instanceof ResourceRegion region) {
            return region.length();
        }
        if (!(resource instanceof stirling.software.common.io.FileSystemResource)
                && !(resource instanceof stirling.software.common.io.ByteArrayResource)) {
            return -1;
        }
        try {
            return resource.contentLength();
        } catch (IOException | RuntimeException e) {
            return -1;
        }
    }

    @Override
    public void writeTo(
            Resource resource,
            Class<?> type,
            Type genericType,
            Annotation[] annotations,
            MediaType mediaType,
            MultivaluedMap<String, Object> httpHeaders,
            OutputStream out)
            throws IOException {
        if (resource instanceof ResourceRegion region) {
            try (InputStream in = region.resource().getInputStream()) {
                in.skipNBytes(region.start());
                long remaining = region.length();
                byte[] buffer = new byte[8192];
                while (remaining > 0) {
                    int read = in.read(buffer, 0, (int) Math.min(buffer.length, remaining));
                    if (read < 0) {
                        break;
                    }
                    out.write(buffer, 0, read);
                    remaining -= read;
                }
            }
            return;
        }
        try (InputStream in = resource.getInputStream()) {
            in.transferTo(out);
        }
    }
}
