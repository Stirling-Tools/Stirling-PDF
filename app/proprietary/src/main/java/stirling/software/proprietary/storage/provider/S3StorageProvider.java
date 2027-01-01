package stirling.software.proprietary.storage.provider;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Paths;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.MediaType;
import org.springframework.web.multipart.MultipartFile;

import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.model.User;

import software.amazon.awssdk.core.ResponseInputStream;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.ContentStreamProvider;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import software.amazon.awssdk.services.s3.presigner.model.PresignedGetObjectRequest;

/** {@link StorageProvider} backed by an S3-compatible object store. */
@Slf4j
public class S3StorageProvider implements StorageProvider, AutoCloseable {

    private static final Pattern CONTROL_CHARACTER_PATTERN = Pattern.compile("\\p{Cntrl}");
    private final S3Client s3Client;
    private final S3Presigner s3Presigner;
    private final String bucket;

    public S3StorageProvider(S3Client s3Client, S3Presigner s3Presigner, String bucket) {
        if (bucket == null || bucket.isBlank()) {
            throw new IllegalArgumentException("S3 bucket must be configured");
        }
        this.s3Client = s3Client;
        this.s3Presigner = s3Presigner;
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

        PutObjectRequest.Builder request =
                PutObjectRequest.builder().bucket(bucket).key(storageKey);
        if (file.getContentType() != null && !file.getContentType().isBlank()) {
            request.contentType(file.getContentType());
        }
        // Reopen the upload per attempt: SDK retries cannot rewind a stream without mark/reset.
        ContentStreamProvider content =
                ContentStreamProvider.fromInputStreamSupplier(() -> openUploadStream(file));
        try {
            s3Client.putObject(
                    request.build(),
                    RequestBody.fromContentProvider(
                            content, file.getSize(), MediaType.APPLICATION_OCTET_STREAM_VALUE));
        } catch (UncheckedIOException e) {
            throw e.getCause();
        } catch (SdkException e) {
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
        GetObjectRequest request =
                GetObjectRequest.builder().bucket(bucket).key(storageKey).build();
        try {
            ResponseInputStream<GetObjectResponse> stream = s3Client.getObject(request);
            long contentLength =
                    stream.response().contentLength() != null
                            ? stream.response().contentLength()
                            : -1;
            return new InputStreamResource(stream) {
                @Override
                public long contentLength() {
                    return contentLength;
                }
            };
        } catch (NoSuchKeyException e) {
            throw new IOException("File not found", e);
        } catch (SdkException e) {
            throw new IOException("Failed to load object from S3", e);
        }
    }

    @Override
    public void delete(String storageKey) throws IOException {
        try {
            s3Client.deleteObject(
                    DeleteObjectRequest.builder().bucket(bucket).key(storageKey).build());
        } catch (SdkException e) {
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
            GetObjectRequest.Builder getBuilder =
                    GetObjectRequest.builder().bucket(bucket).key(storageKey);
            String disposition = buildContentDisposition(inline, originalFilename);
            if (disposition != null) {
                getBuilder.responseContentDisposition(disposition);
            }
            GetObjectPresignRequest presignRequest =
                    GetObjectPresignRequest.builder()
                            .signatureDuration(effectiveTtl)
                            .getObjectRequest(getBuilder.build())
                            .build();
            PresignedGetObjectRequest presigned = s3Presigner.presignGetObject(presignRequest);
            return Optional.of(presigned.url().toURI());
        } catch (SdkException | URISyntaxException e) {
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
        String type = inline ? "inline" : "attachment";
        // Non-ASCII names need the RFC 6266 filename* form; Spring adds an ASCII fallback.
        if (!StandardCharsets.US_ASCII.newEncoder().canEncode(stripped)) {
            return ContentDisposition.builder(type)
                    .filename(stripped, StandardCharsets.UTF_8)
                    .build()
                    .toString();
        }
        // Escape per RFC 6266 quoted-string rules.
        String escaped = stripped.replace("\\", "\\\\").replace("\"", "\\\"");
        return type + "; filename=\"" + escaped + "\"";
    }

    @Override
    public void close() {
        try {
            s3Presigner.close();
        } catch (Exception e) {
            log.warn("Error closing S3 presigner", e);
        }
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
