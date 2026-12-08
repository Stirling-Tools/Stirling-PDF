package stirling.software.common.web;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * A {@link MultipartFile} held in memory. {@link #filePath()} spools the bytes to a temp file on
 * first use; that file is deleted on JVM exit.
 */
public class InMemoryMultipartFile implements MultipartFile {

    private final String name;
    private final String originalFilename;
    private final String contentType;
    private final byte[] content;
    private Path spooled;

    public InMemoryMultipartFile(String name, byte[] content) {
        this(name, "", null, content);
    }

    public InMemoryMultipartFile(String name, InputStream content) throws IOException {
        this(name, "", null, content.readAllBytes());
    }

    public InMemoryMultipartFile(
            String name, String originalFilename, String contentType, byte[] content) {
        this.name = name == null ? "" : name;
        this.originalFilename = originalFilename == null ? "" : originalFilename;
        this.contentType = contentType;
        this.content = content == null ? new byte[0] : content;
    }

    public InMemoryMultipartFile(
            String name, String originalFilename, String contentType, InputStream content)
            throws IOException {
        this(name, originalFilename, contentType, content.readAllBytes());
    }

    @Override
    public String getName() {
        return name;
    }

    @Override
    public String getOriginalFilename() {
        return originalFilename;
    }

    @Override
    public String getContentType() {
        return contentType;
    }

    @Override
    public long getSize() {
        return content.length;
    }

    @Override
    public byte[] getBytes() {
        return content;
    }

    @Override
    public InputStream getInputStream() {
        return new ByteArrayInputStream(content);
    }

    @Override
    public synchronized Path filePath() {
        if (spooled == null) {
            try {
                spooled = Files.createTempFile("stirling-upload-", ".tmp");
                spooled.toFile().deleteOnExit();
                Files.write(spooled, content);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
        return spooled;
    }
}
