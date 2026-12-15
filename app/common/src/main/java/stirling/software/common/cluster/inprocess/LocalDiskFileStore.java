package stirling.software.common.cluster.inprocess;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryIteratorException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import java.util.regex.Pattern;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.FileStore;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.WorkFiles;

/** Local-disk {@link FileStore} storing files under a base directory keyed by a UUID file id. */
@Slf4j
public class LocalDiskFileStore implements FileStore {

    private static final String OWNER_SUFFIX = ".owner";

    // File ids are generated as random UUIDs; reject anything else so a tainted id can never reach
    // Files.* APIs (defence in depth on top of the resolve() prefix check, and silences CodeQL's
    // path-injection finding on the resolveOwner sidecar lookup).
    private static final Pattern UUID_PATTERN =
            Pattern.compile(
                    "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");

    private final String baseDirPath;
    private final boolean defaultLocation;
    // Fixed-size lock stripes so concurrent store/delete on the same (or colliding) fileId
    // serialise the data-file + owner-sidecar pair as one critical section. Striped (not
    // per-id) so the map never has to be cleaned up; collisions across unrelated ids are
    // harmless contention.
    private static final int LOCK_STRIPES = 64;
    private final ReentrantLock[] stripes = new ReentrantLock[LOCK_STRIPES];

    public LocalDiskFileStore(String baseDirPath) {
        this(baseDirPath, false);
    }

    /**
     * @param defaultLocation whether {@code baseDirPath} is the app's own default rather than a
     *     directory an operator chose, whose attributes are left as they are
     */
    LocalDiskFileStore(String baseDirPath, boolean defaultLocation) {
        this.baseDirPath = baseDirPath;
        this.defaultLocation = defaultLocation;
        for (int i = 0; i < LOCK_STRIPES; i++) {
            stripes[i] = new ReentrantLock();
        }
    }

    @Override
    public Stored store(InputStream in, String originalName, String owner) throws IOException {
        String fileId = UUID.randomUUID().toString();
        Path filePath = resolve(fileId);
        createBaseDirectory();
        ReentrantLock lock = acquire(fileId);
        boolean success = false;
        try {
            long size = WorkFiles.copy(in, filePath);
            writeOwner(fileId, owner);
            success = true;
            return new Stored(fileId, size);
        } finally {
            if (!success) {
                cleanupAfterFailedStore(fileId, filePath);
            }
            release(fileId, lock);
        }
    }

    /**
     * File-to-file copy. Both ends are file channels, so on Linux the JDK can hand the transfer to
     * the kernel rather than pull the bytes through the JVM heap.
     */
    @Override
    public Stored store(Path source, String originalName, String owner) throws IOException {
        String fileId = UUID.randomUUID().toString();
        Path filePath = resolve(fileId);
        createBaseDirectory();
        ReentrantLock lock = acquire(fileId);
        boolean success = false;
        try {
            long size = WorkFiles.copy(source, filePath);
            writeOwner(fileId, owner);
            success = true;
            return new Stored(fileId, size);
        } finally {
            if (!success) {
                cleanupAfterFailedStore(fileId, filePath);
            }
            release(fileId, lock);
        }
    }

    private void writeOwner(String fileId, String owner) throws IOException {
        if (owner == null || owner.isBlank()) {
            return;
        }
        Path ownerPath = resolveOwner(fileId);
        WorkFiles.copy(new ByteArrayInputStream(owner.getBytes(StandardCharsets.UTF_8)), ownerPath);
    }

    void createBaseDirectory() throws IOException {
        Path baseDir = Path.of(baseDirPath);
        if (defaultLocation) {
            WorkFiles.createDefaultDirectory(baseDir);
        } else {
            WorkFiles.createDirectory(baseDir);
        }
    }

    private void cleanupAfterFailedStore(String fileId, Path filePath) {
        try {
            Files.deleteIfExists(filePath);
        } catch (IOException cleanupEx) {
            log.warn("Failed to clean up partial file {} after store failure", filePath, cleanupEx);
        }
        try {
            Files.deleteIfExists(resolveOwner(fileId));
        } catch (IOException cleanupEx) {
            log.warn("Failed to clean up owner sidecar for {} after store failure", fileId);
        }
    }

    @Override
    public InputStream retrieve(String fileId) throws IOException {
        return new BufferedInputStream(Files.newInputStream(resolve(fileId)));
    }

    @Override
    public byte[] retrieveBytes(String fileId) throws IOException {
        Path filePath = resolve(fileId);
        if (!Files.exists(filePath)) {
            throw ExceptionUtils.createFileNotFoundException(fileId);
        }
        return Files.readAllBytes(filePath);
    }

    @Override
    public long size(String fileId) throws IOException {
        Path filePath = resolve(fileId);
        if (!Files.exists(filePath)) {
            throw ExceptionUtils.createFileNotFoundException(fileId);
        }
        return Files.size(filePath);
    }

    @Override
    public boolean delete(String fileId) {
        ReentrantLock lock = acquire(fileId);
        try {
            // Data first, owner second: a concurrent retrieve that observes the transient
            // (data-gone, owner-still-present) window simply fails with IOException; the inverse
            // order would briefly look like an unowned file and could grant cross-user access.
            boolean removed;
            try {
                removed = Files.deleteIfExists(resolve(fileId));
            } catch (IOException e) {
                log.error("Error deleting file with ID: {}", fileId, e);
                return false;
            }
            try {
                Files.deleteIfExists(resolveOwner(fileId));
            } catch (IOException e) {
                log.warn("Error deleting owner sidecar for file ID: {}", fileId, e);
            }
            return removed;
        } finally {
            release(fileId, lock);
        }
    }

    /** Files whose names this store could not have generated are left alone. */
    @Override
    public int deleteOlderThan(Duration age) {
        Path baseDir = Path.of(baseDirPath);
        if (!Files.isDirectory(baseDir)) {
            return 0;
        }
        Instant cutoff = Instant.now().minus(age);
        int deleted = 0;
        try (DirectoryStream<Path> files = Files.newDirectoryStream(baseDir)) {
            for (Path file : files) {
                try {
                    if (isExpired(file, cutoff) && deleteExpired(file)) {
                        deleted++;
                    }
                } catch (IOException e) {
                    log.debug("Could not remove old file {}", file, e);
                }
            }
        } catch (IOException | DirectoryIteratorException e) {
            log.warn("Could not finish removing old files from {}", baseDir, e);
        }
        return deleted;
    }

    /** An owner sidecar outlives its data here too, so that the data is never left unowned. */
    private boolean deleteExpired(Path file) throws IOException {
        String name = file.getFileName().toString();
        if (!name.endsWith(OWNER_SUFFIX)) {
            return delete(name);
        }
        if (!exists(name.substring(0, name.length() - OWNER_SUFFIX.length()))) {
            Files.deleteIfExists(file);
        }
        return false;
    }

    private static boolean isExpired(Path file, Instant cutoff) throws IOException {
        String name = file.getFileName().toString();
        String fileId =
                name.endsWith(OWNER_SUFFIX)
                        ? name.substring(0, name.length() - OWNER_SUFFIX.length())
                        : name;
        return UUID_PATTERN.matcher(fileId).matches()
                && Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
                && Files.getLastModifiedTime(file).toInstant().isBefore(cutoff);
    }

    @Override
    public boolean exists(String fileId) {
        return Files.exists(resolve(fileId));
    }

    @Override
    public String getOwner(String fileId) throws IOException {
        Path ownerPath = resolveOwner(fileId);
        if (!Files.exists(ownerPath)) {
            return null;
        }
        byte[] bytes = Files.readAllBytes(ownerPath);
        if (bytes.length == 0) {
            return null;
        }
        return new String(bytes, StandardCharsets.UTF_8);
    }

    public Path resolve(String fileId) {
        if (fileId == null || !UUID_PATTERN.matcher(fileId).matches()) {
            throw new IllegalArgumentException("Invalid file ID");
        }
        Path basePath = Path.of(baseDirPath).normalize().toAbsolutePath();
        Path resolvedPath = basePath.resolve(fileId).normalize();
        if (!resolvedPath.startsWith(basePath)) {
            throw new IllegalArgumentException("File ID resolves to an invalid path");
        }
        return resolvedPath;
    }

    private Path resolveOwner(String fileId) {
        Path data = resolve(fileId);
        return data.resolveSibling(data.getFileName().toString() + OWNER_SUFFIX);
    }

    private ReentrantLock acquire(String fileId) {
        ReentrantLock lock = stripes[(fileId.hashCode() & Integer.MAX_VALUE) % LOCK_STRIPES];
        lock.lock();
        return lock;
    }

    private void release(String fileId, ReentrantLock lock) {
        lock.unlock();
    }
}
