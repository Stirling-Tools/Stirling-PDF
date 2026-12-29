package stirling.software.common.util;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

import org.springframework.web.multipart.MultipartFile;

/**
 * An upload whose bytes live in a Stirling-owned temp file. Used where several components need to
 * read the same upload. {@link #transferTo} links the backing file to the destination when the
 * filesystem allows it so both paths stay readable without copying; {@link #close()} deletes the
 * backing file.
 */
public final class FileBackedMultipartFile implements MultipartFile, AutoCloseable {

    private final Path path;
    private final String name;
    private final String originalFilename;
    private final String contentType;
    private final long size;
    private final TempFileManager tempFileManager;

    private FileBackedMultipartFile(
            Path path,
            String name,
            String originalFilename,
            String contentType,
            long size,
            TempFileManager tempFileManager) {
        this.path = path;
        this.name = name;
        this.originalFilename = originalFilename;
        this.contentType = contentType;
        this.size = size;
        this.tempFileManager = tempFileManager;
    }

    /**
     * Moves {@code upload}'s container-spooled bytes into a temp file once and wraps it for
     * repeated reads. An upload that is already file-backed is returned as-is; closing the returned
     * wrapper deletes its backing file.
     */
    public static FileBackedMultipartFile spool(MultipartFile upload, String suffix)
            throws IOException {
        return spool(upload, suffix, null);
    }

    /**
     * Moves {@code upload}'s container-spooled bytes into a {@link TempFileManager}-registered temp
     * file once and wraps it for repeated reads.
     */
    public static FileBackedMultipartFile spool(
            MultipartFile upload, String suffix, TempFileManager tempFileManager)
            throws IOException {
        if (upload instanceof FileBackedMultipartFile backed) {
            return backed;
        }
        Path temp =
                tempFileManager != null
                        ? tempFileManager.createTempFile(suffix).toPath()
                        : Files.createTempFile("stirling-pdf-upload-", suffix);
        String name = upload.getName();
        String originalFilename = upload.getOriginalFilename();
        String contentType = upload.getContentType();
        long size = upload.getSize();
        try {
            upload.transferTo(temp.toFile().getAbsoluteFile());
        } catch (IOException | RuntimeException e) {
            if (tempFileManager != null) {
                tempFileManager.deleteTempFile(temp);
            } else {
                Files.deleteIfExists(temp);
            }
            throw e;
        }
        return new FileBackedMultipartFile(
                temp, name, originalFilename, contentType, size, tempFileManager);
    }

    public Path getPath() {
        return path;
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
    public boolean isEmpty() {
        return size == 0;
    }

    @Override
    public long getSize() {
        return size;
    }

    @Override
    public byte[] getBytes() throws IOException {
        return Files.readAllBytes(path);
    }

    @Override
    public InputStream getInputStream() throws IOException {
        return Files.newInputStream(path);
    }

    @Override
    public void transferTo(File dest) throws IOException {
        transferTo(dest.toPath());
    }

    @Override
    public void transferTo(Path dest) throws IOException {
        if (path.toAbsolutePath().normalize().equals(dest.toAbsolutePath().normalize())) {
            return;
        }
        try {
            Files.deleteIfExists(dest);
            Files.createLink(dest, path);
        } catch (IOException | UnsupportedOperationException linkFailure) {
            try {
                Files.copy(path, dest, StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException copyFailure) {
                copyFailure.addSuppressed(linkFailure);
                throw copyFailure;
            }
        }
    }

    @Override
    public void close() throws IOException {
        if (tempFileManager != null) {
            tempFileManager.deleteTempFile(path);
        } else {
            Files.deleteIfExists(path);
        }
    }
}
