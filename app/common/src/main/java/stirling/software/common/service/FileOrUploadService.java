package stirling.software.common.service;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.*;

import org.eclipse.microprofile.config.inject.ConfigProperty;

import jakarta.enterprise.context.ApplicationScoped;

import lombok.RequiredArgsConstructor;

import stirling.software.common.io.InputStreamSource;
import stirling.software.common.web.MultipartFile;

@ApplicationScoped
@RequiredArgsConstructor
public class FileOrUploadService {

    @ConfigProperty(name = "stirling.tempDir", defaultValue = "/tmp/stirling-files")
    private String tempDirPath;

    public Path resolveFilePath(String fileId) {
        return Path.of(tempDirPath).resolve(fileId);
    }

    /**
     * MultipartFile over stored content that is read on demand rather than held in the heap. Each
     * {@code getInputStream()} opens a new stream (a file handle or S3 connection) that the caller
     * must close.
     */
    public MultipartFile toStreamingMultipartFile(
            String name, long size, InputStreamSource source) {
        return new StreamingMultipartFile(name, size, source);
    }

    private static class StreamingMultipartFile implements MultipartFile {
        private final String name;
        private final long size;
        private final InputStreamSource source;

        StreamingMultipartFile(String name, long size, InputStreamSource source) {
            this.name = name;
            this.size = size;
            this.source = source;
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public String getOriginalFilename() {
            return name;
        }

        @Override
        public String getContentType() {
            return "application/pdf";
        }

        @Override
        public boolean isEmpty() {
            return size == 0;
        }

        @Override
        public long getSize() {
            return size;
        }

        @Override
        public byte[] getBytes() throws IOException {
            try (InputStream in = source.getInputStream()) {
                return in.readAllBytes();
            }
        }

        @Override
        public InputStream getInputStream() throws IOException {
            return source.getInputStream();
        }

        @Override
        public void transferTo(File dest) throws IOException, IllegalStateException {
            try (InputStream in = source.getInputStream()) {
                Files.copy(in, dest.toPath(), StandardCopyOption.REPLACE_EXISTING);
            }
        }
    }
}
