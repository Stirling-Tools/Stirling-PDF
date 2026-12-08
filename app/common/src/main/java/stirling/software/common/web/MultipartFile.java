package stirling.software.common.web;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.ws.rs.core.MultivaluedHashMap;
import jakarta.ws.rs.core.MultivaluedMap;

/**
 * A file received in a multipart request or built in memory. Extends {@link FileUpload} so any
 * instance can be placed in a request DTO field that Quarkus REST binds with {@code @RestForm}.
 *
 * <p>{@link #getInputStream()} returns a new stream on every call; callers close it.
 */
public interface MultipartFile extends FileUpload, stirling.software.common.io.InputStreamSource {

    /** Form field name of the part. */
    String getName();

    /** Client-supplied file name, possibly {@code null} or containing path segments. */
    String getOriginalFilename();

    String getContentType();

    long getSize();

    default boolean isEmpty() {
        return getSize() == 0;
    }

    default byte[] getBytes() throws IOException {
        try (InputStream in = getInputStream()) {
            return in.readAllBytes();
        }
    }

    InputStream getInputStream() throws IOException;

    /** Spring's MultipartFileResource view: original filename, known size, fresh streams. */
    default stirling.software.common.io.Resource getResource() {
        MultipartFile file = this;
        return new stirling.software.common.io.Resource() {
            @Override
            public InputStream getInputStream() throws IOException {
                return file.getInputStream();
            }

            @Override
            public boolean exists() {
                return true;
            }

            @Override
            public boolean isOpen() {
                return true;
            }

            @Override
            public long contentLength() {
                return file.getSize();
            }

            @Override
            public String getFilename() {
                return file.getOriginalFilename();
            }

            @Override
            public String getDescription() {
                return "MultipartFile resource [" + file.getName() + "]";
            }
        };
    }

    default void transferTo(Path dest) throws IOException {
        try (InputStream in = getInputStream()) {
            Files.copy(in, dest, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    default void transferTo(File dest) throws IOException {
        transferTo(dest.toPath());
    }

    @Override
    default String name() {
        return getName();
    }

    /** On-disk upload location, or {@code null} for content that only lives in memory. */
    @Override
    default Path filePath() {
        return null;
    }

    @Override
    default String fileName() {
        return getOriginalFilename();
    }

    @Override
    default long size() {
        return getSize();
    }

    @Override
    default String contentType() {
        return getContentType();
    }

    @Override
    default String charSet() {
        return StandardCharsets.UTF_8.name();
    }

    @Override
    default MultivaluedMap<String, String> getHeaders() {
        MultivaluedMap<String, String> headers = new MultivaluedHashMap<>();
        if (getContentType() != null) {
            headers.putSingle("Content-Type", getContentType());
        }
        return headers;
    }
}
