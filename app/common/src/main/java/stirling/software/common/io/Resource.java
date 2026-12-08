package stirling.software.common.io;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.Charset;

/**
 * Readable content from a file, the classpath, memory or a stream. REST resources may return one as
 * a response entity; {@code ResourceMessageBodyWriter} streams it.
 */
public interface Resource extends InputStreamSource {

    /** Opens a new stream; the caller closes it. Single-use resources allow only one call. */
    InputStream getInputStream() throws IOException;

    boolean exists();

    default boolean isReadable() {
        return exists();
    }

    /** True when the content is a single already-open stream that can be read only once. */
    default boolean isOpen() {
        return false;
    }

    /** File name without directories, or {@code null} when the content has none. */
    String getFilename();

    String getDescription();

    /** Length in bytes; may read the whole content when the size is not otherwise known. */
    default long contentLength() throws IOException {
        try (InputStream in = getInputStream()) {
            return in.transferTo(java.io.OutputStream.nullOutputStream());
        }
    }

    /** True when {@link #getFile()} can return a file on disk. */
    default boolean isFile() {
        return false;
    }

    default File getFile() throws IOException {
        throw new FileNotFoundException(getDescription() + " is not a file");
    }

    default URL getURL() throws IOException {
        throw new FileNotFoundException(getDescription() + " has no URL");
    }

    default long lastModified() throws IOException {
        return getFile().lastModified();
    }

    default byte[] getContentAsByteArray() throws IOException {
        try (InputStream in = getInputStream()) {
            return in.readAllBytes();
        }
    }

    default String getContentAsString(Charset charset) throws IOException {
        return new String(getContentAsByteArray(), charset);
    }
}
