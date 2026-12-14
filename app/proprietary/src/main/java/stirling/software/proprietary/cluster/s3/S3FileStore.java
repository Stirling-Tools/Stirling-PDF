package stirling.software.proprietary.cluster.s3;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Collections;
import java.util.Map;
import java.util.UUID;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.FileStore;
import stirling.software.common.util.ExceptionUtils;

/**
 * S3-backed {@link FileStore} for transient job-result files. Objects are namespaced under a
 * configurable key prefix (default {@code transient/}) and can coexist in the same bucket as {@code
 * S3StorageProvider}.
 */
@Slf4j
public class S3FileStore implements FileStore, AutoCloseable {

    public static final String DEFAULT_KEY_PREFIX = "transient/";
    static final String OWNER_METADATA_KEY = "owner";

    private final MiniS3Client s3Client;
    private final String bucket;
    private final String keyPrefix;
    private final boolean ownsClient;

    public S3FileStore(MiniS3Client s3Client, String bucket) {
        this(s3Client, bucket, DEFAULT_KEY_PREFIX, true);
    }

    public S3FileStore(MiniS3Client s3Client, String bucket, String keyPrefix) {
        this(s3Client, bucket, keyPrefix, true);
    }

    /**
     * @param ownsClient when true, {@link #close()} will close the supplied client. Set to false in
     *     tests that share the client with another consumer.
     */
    public S3FileStore(MiniS3Client s3Client, String bucket, String keyPrefix, boolean ownsClient) {
        if (bucket == null || bucket.isBlank()) {
            throw new IllegalArgumentException("S3 bucket must be configured");
        }
        this.s3Client = s3Client;
        this.bucket = bucket;
        this.keyPrefix = normalizePrefix(keyPrefix);
        this.ownsClient = ownsClient;
    }

    @Override
    public Stored store(InputStream in, String originalName, String owner) throws IOException {
        String fileId = UUID.randomUUID().toString();
        // S3 PUT requires a known content-length; spool to a temp file first so memory stays
        // bounded for large payloads, then stream the file to S3 via RequestBody.fromFile.
        Path tempFile = Files.createTempFile("s3-upload-", ".bin");
        long size;
        try {
            try (InputStream src = in) {
                Files.copy(src, tempFile, StandardCopyOption.REPLACE_EXISTING);
            }
            size = Files.size(tempFile);
            Map<String, String> metadata =
                    owner != null && !owner.isBlank()
                            ? Map.of(OWNER_METADATA_KEY, owner)
                            : Map.of();
            try {
                s3Client.putObjectFile(
                        bucket,
                        resolveKey(fileId),
                        tempFile,
                        new MiniS3Client.PutOptions(null, metadata, null, null, null));
            } catch (S3Exception e) {
                throw new IOException("Failed to upload object to S3", e);
            }
        } finally {
            try {
                Files.deleteIfExists(tempFile);
            } catch (IOException cleanupError) {
                log.warn("Failed to delete S3 upload temp file: {}", tempFile, cleanupError);
            }
        }
        return new Stored(fileId, size);
    }

    @Override
    public InputStream retrieve(String fileId) throws IOException {
        validateFileId(fileId);
        try {
            return new BufferedInputStream(
                    s3Client.getObject(bucket, resolveKey(fileId), null).body());
        } catch (S3Exception e) {
            if (e.isNotFound()) {
                throw ExceptionUtils.createFileNotFoundException(fileId, e);
            }
            throw new IOException("Failed to load object from S3", e);
        }
    }

    @Override
    public byte[] retrieveBytes(String fileId) throws IOException {
        validateFileId(fileId);
        try (InputStream stream = s3Client.getObject(bucket, resolveKey(fileId), null).body()) {
            return stream.readAllBytes();
        } catch (S3Exception e) {
            if (e.isNotFound()) {
                throw ExceptionUtils.createFileNotFoundException(fileId, e);
            }
            throw new IOException("Failed to load object from S3", e);
        }
    }

    @Override
    public long size(String fileId) throws IOException {
        validateFileId(fileId);
        try {
            long length = s3Client.headObject(bucket, resolveKey(fileId)).contentLength();
            return length < 0 ? 0L : length;
        } catch (S3Exception e) {
            if (e.isNotFound()) {
                throw ExceptionUtils.createFileNotFoundException(fileId, e);
            }
            throw new IOException("Failed to head object in S3", e);
        }
    }

    @Override
    public boolean delete(String fileId) {
        try {
            validateFileId(fileId);
        } catch (IllegalArgumentException e) {
            log.warn("Refusing to delete invalid file id: {}", fileId);
            return false;
        }
        try {
            s3Client.deleteObject(bucket, resolveKey(fileId));
            return true;
        } catch (S3Exception | IOException e) {
            log.error("Error deleting file with ID: {}", fileId, e);
            return false;
        }
    }

    @Override
    public boolean exists(String fileId) {
        try {
            validateFileId(fileId);
        } catch (IllegalArgumentException e) {
            return false;
        }
        try {
            s3Client.headObject(bucket, resolveKey(fileId));
            return true;
        } catch (S3Exception e) {
            if (e.isNotFound()) {
                return false;
            }
            log.warn("Error checking existence for file ID: {}", fileId, e);
            return false;
        } catch (IOException e) {
            log.warn("Error checking existence for file ID: {}", fileId, e);
            return false;
        }
    }

    @Override
    public String getOwner(String fileId) throws IOException {
        try {
            validateFileId(fileId);
        } catch (IllegalArgumentException e) {
            return null;
        }
        try {
            Map<String, String> metadata =
                    s3Client.headObject(bucket, resolveKey(fileId)).metadata();
            if (metadata == null) {
                metadata = Collections.emptyMap();
            }
            String owner = metadata.get(OWNER_METADATA_KEY);
            if (owner != null && !owner.isBlank()) {
                return owner;
            }
            return null;
        } catch (S3Exception e) {
            if (e.isNotFound()) {
                return null;
            }
            throw new IOException("Failed to read owner metadata from S3", e);
        }
    }

    @Override
    public void close() {
        if (!ownsClient) {
            return;
        }
        try {
            s3Client.close();
        } catch (Exception e) {
            log.warn("Error closing S3 client", e);
        }
    }

    String resolveKey(String fileId) {
        return keyPrefix + fileId;
    }

    private static void validateFileId(String fileId) {
        if (fileId == null || fileId.isBlank()) {
            throw new IllegalArgumentException("File ID must not be blank");
        }
        if (fileId.contains(".") || fileId.contains("/") || fileId.contains("\\")) {
            throw new IllegalArgumentException("Invalid file ID");
        }
    }

    private static String normalizePrefix(String prefix) {
        if (prefix == null || prefix.isBlank()) {
            return "";
        }
        String trimmed = prefix.trim();
        if (trimmed.startsWith("/")) {
            trimmed = trimmed.substring(1);
        }
        if (!trimmed.isEmpty() && !trimmed.endsWith("/")) {
            trimmed = trimmed + "/";
        }
        return trimmed;
    }
}
