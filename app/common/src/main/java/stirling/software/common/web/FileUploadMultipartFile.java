package stirling.software.common.web;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;

import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.ws.rs.core.MultivaluedMap;

/** Adapts a part received by Quarkus REST; the temp file it reads is owned by Quarkus. */
public final class FileUploadMultipartFile implements MultipartFile {

    private final FileUpload delegate;

    FileUploadMultipartFile(FileUpload delegate) {
        this.delegate = delegate;
    }

    @Override
    public String getName() {
        return delegate.name();
    }

    @Override
    public String getOriginalFilename() {
        return delegate.fileName();
    }

    @Override
    public String getContentType() {
        return delegate.contentType();
    }

    @Override
    public long getSize() {
        return delegate.size();
    }

    @Override
    public InputStream getInputStream() throws IOException {
        return Files.newInputStream(delegate.uploadedFile());
    }

    @Override
    public Path filePath() {
        return delegate.filePath();
    }

    @Override
    public String charSet() {
        return delegate.charSet();
    }

    @Override
    public MultivaluedMap<String, String> getHeaders() {
        return delegate.getHeaders();
    }
}
