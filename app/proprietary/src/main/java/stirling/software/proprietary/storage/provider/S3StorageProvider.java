package stirling.software.proprietary.storage.provider;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.nio.file.Paths;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.web.multipart.MultipartFile;

import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.cluster.s3.MiniS3Client;
import stirling.software.proprietary.cluster.s3.S3Exception;
import stirling.software.proprietary.security.model.User;

/** {@link StorageProvider} backed by an S3-compatible object store. */
@Slf4j
public class S3StorageProvider implements StorageProvider, AutoCloseable {

    private static final Pattern CONTROL_CHARACTER_PATTERN = Pattern.compile("\\p{Cntrl}");
    private final MiniS3Client s3Client;
    private final String bucket;

    public S3StorageProvider(MiniS3Client s3Client, String bucket) {
        if (bucket == null || bucket.isBlank()) {
            throw new IllegalArgumentException("S3 bucket must be configured");
        }
        this.s3Client = s3Client;
        this.bucket = bucket;
    }

    @Override
    public StoredObject store(User owner, MultipartFile file) throws IOException {
        if (owner == null || owner.getId() == null) {
            throw new IllegalArgumentException("owner.id is required for S3 storage key");
        }
        String originalFilename = sanitizeFilename(file.getOriginalFilename());
        // Key is opaque ({ownerId}/{uuid}) so non-ASCII filenames don't break vendors that
        // restrict key charset (e.g. Supabase Storage returns 400 Invalid key on unicode).
        // The display name is preserved in StoredObject.originalFilename and the DB row.
        String storageKey = owner.getId() + "/" + UUID.randomUUID();

        String contentType =
                file.getContentType() != null && !file.getContentType().isBlank()
                        ? file.getContentType()
                        : MediaType.APPLICATION_OCTET_STREAM_VALUE;
        try {
            // The client reopens the stream per attempt (hash pass + send retries), so a
            // retry never needs mark/reset on the upload stream.
            s3Client.putObject(
                    bucket,
                    storageKey,
                    () -> openUploadStream(file),
                    new MiniS3Client.PutOptions(contentType, java.util.Map.of(), null, null, null));
        } catch (UncheckedIOException e) {
            throw e.getCause();
        } catch (S3Exception e) {
            throw new IOException("Failed to upload object to S3", e);
        }

        return StoredObject.builder()
                .storageKey(storageKey)
                .originalFilename(originalFilename)
                .contentType(file.getContentType())
                .sizeBytes(file.getSize())
                .build();
    }

    @Override
    public Resource load(String storageKey) throws IOException {
        try {
            MiniS3Client.GetResult result = s3Client.getObject(bucket, storageKey, null);
            long contentLength = result.contentLength();
            return new InputStreamResource(result.body()) {
                @Override
                public long contentLength() {
                    return contentLength;
                }
            };
        } catch (S3Exception e) {
            throw new IOException(
                    e.isNotFound() ? "File not found" : "Failed to load object from S3", e);
        }
    }

    @Override
    public void delete(String storageKey) throws IOException {
        try {
            s3Client.deleteObject(bucket, storageKey);
        } catch (S3Exception e) {
            throw new IOException("Failed to delete object from S3", e);
        }
    }

    @Override
    public Optional<URI> signedDownloadUrl(String storageKey, Duration ttl) throws IOException {
        return signedDownloadUrl(storageKey, ttl, false, null);
    }

    @Override
    public Optional<URI> signedDownloadUrl(
            String storageKey, Duration ttl, boolean inline, String originalFilename)
            throws IOException {
        if (storageKey == null || storageKey.isBlank()) {
            return Optional.empty();
        }
        Duration effectiveTtl =
                ttl == null || ttl.isZero() || ttl.isNegative() ? Duration.ofMinutes(5) : ttl;
        try {
            String disposition = buildContentDisposition(inline, originalFilename);
            return Optional.of(
                    s3Client.presignGetObject(bucket, storageKey, effectiveTtl, disposition));
        } catch (IOException e) {
            log.warn("Failed to create presigned S3 GET URL for key {}", storageKey, e);
            return Optional.empty();
        }
    }

    // Returns null when originalFilename is blank; S3 falls back to its own default in that case.
    static String buildContentDisposition(boolean inline, String originalFilename) {
        if (originalFilename == null || originalFilename.isBlank()) {
            return null;
        }
        // Strip CR/LF and other control chars before path parsing (Path.of throws on them on
        // Windows, and they defeat header parsers).
        String stripped = CONTROL_CHARACTER_PATTERN.matcher(originalFilename).replaceAll("");
        // Use only the basename to avoid leaking directory structure into the header.
        int lastSeparator = Math.max(stripped.lastIndexOf('/'), stripped.lastIndexOf('\\'));
        if (lastSeparator >= 0) {
            stripped = stripped.substring(lastSeparator + 1);
        }
        if (stripped.isBlank()) {
            return null;
        }
        // Escape per RFC 6266 quoted-string rules.
        String escaped = stripped.replace("\\", "\\\\").replace("\"", "\\\"");
        return (inline ? "inline" : "attachment") + "; filename=\"" + escaped + "\"";
    }

    @Override
    public void close() {
        try {
            s3Client.close();
        } catch (Exception e) {
            log.warn("Error closing S3 client", e);
        }
    }

    private static InputStream openUploadStream(MultipartFile file) {
        try {
            return file.getInputStream();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private String sanitizeFilename(String filename) {
        if (filename == null || filename.isBlank()) {
            return "file";
        }
        String stripped =
                CONTROL_CHARACTER_PATTERN
                        .matcher(Paths.get(filename).getFileName().toString())
                        .replaceAll("");
        return stripped.isBlank() ? "file" : stripped;
    }
}
