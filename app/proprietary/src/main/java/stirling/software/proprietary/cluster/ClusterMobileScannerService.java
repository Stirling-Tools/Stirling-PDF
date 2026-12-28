package stirling.software.proprietary.cluster;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Predicate;

import org.springframework.context.annotation.Primary;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.DistributedLock;
import stirling.software.common.cluster.DistributedLock.LockHandle;
import stirling.software.common.cluster.FileStore;
import stirling.software.common.cluster.KeyValueCache;
import stirling.software.common.service.MobileScannerService;
import stirling.software.proprietary.cluster.valkey.ConditionalOnValkeyBackplane;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * Mobile scanner sessions every node can serve, since the phone and the desktop often reach
 * different ones. Same limits and one-time downloads as the single-node service it replaces.
 */
@Slf4j
@Service
@Primary
@ConditionalOnValkeyBackplane
public class ClusterMobileScannerService extends MobileScannerService {

    private static final String NAMESPACE = "mobile-scanner";
    private static final String USAGE_KEY = "usage";
    private static final String SESSION_KEY = "session:";
    // Outlives the session, so the cleanup can still find an expired session's files.
    private static final Duration STATE_TTL = Duration.ofMillis(3 * SESSION_TIMEOUT_MS);
    private static final Duration LOCK_LEASE = Duration.ofSeconds(10);
    private static final long LOCK_WAIT_MS = 5_000;
    // The desktop gives up after 5 minutes, so a claim older than this is no longer in use.
    static final long DOWNLOAD_CLAIM_MS = 6 * 60_000;
    private static final TypeReference<Map<String, Usage>> USAGE_TYPE = new TypeReference<>() {};

    /**
     * What a session counts toward the limits, uploads in progress included. A download gives back
     * its bytes but not its file slot.
     */
    record Usage(long createdAt, int fileCount, long bytes) {
        Usage plus(int files, long size) {
            return new Usage(createdAt, fileCount + files, bytes + size);
        }
    }

    /** {@code claimedAt} is when a desktop started downloading it, or 0. */
    record StoredScan(String name, long size, String contentType, String fileId, long claimedAt) {
        StoredScan withClaimedAt(long value) {
            return new StoredScan(name, size, contentType, fileId, value);
        }
    }

    /** The exact claim a response holds, so its end cannot touch a later claim or scan. */
    private record Download(StoredScan claimed, Path copy) {}

    record Session(long createdAt, List<StoredScan> files) {}

    // Not a user, so a job cannot take a scan as its input by file id
    static final String FILE_OWNER = "mobile-scanner:";

    private final KeyValueCache cache;
    private final DistributedLock lock;
    private final FileStore fileStore;
    private final ObjectMapper mapper;
    // Downloads this node is serving, by session and file name.
    private final Map<String, Download> downloads = new ConcurrentHashMap<>();

    public ClusterMobileScannerService(
            KeyValueCache cache, DistributedLock lock, FileStore fileStore, ObjectMapper mapper)
            throws IOException {
        this.cache = cache;
        this.lock = lock;
        this.fileStore = fileStore;
        this.mapper = mapper;
    }

    @Override
    public SessionInfo createSession(String sessionId) {
        validateSessionId(sessionId);
        long now = System.currentTimeMillis();
        List<String> removed = new ArrayList<>();
        try (LockHandle held = acquire()) {
            String stored = storedUsage();
            Map<String, Usage> usage = readUsage(stored);
            usage.remove(sessionId);
            if (usage.size() >= MAX_ACTIVE_SESSIONS) {
                removeExpired(usage, now, removed);
            }
            if (usage.size() >= MAX_ACTIVE_SESSIONS) {
                throw new UploadLimitException("Too many active mobile upload sessions", true);
            }
            Session old = readSession(sessionId).orElse(null);
            writeSession(held, sessionId, old, new Session(now, List.of()));
            if (old != null) {
                old.files().forEach(scan -> removed.add(scan.fileId()));
            }
            usage.put(sessionId, new Usage(now, 0, 0));
            writeUsage(stored, usage);
        } finally {
            removed.forEach(fileStore::delete);
        }
        log.info("Created mobile scanner session: {}", sessionId);
        return info(sessionId, now);
    }

    @Override
    public SessionInfo validateSession(String sessionId) {
        return liveSession(sessionId).map(s -> info(sessionId, s.createdAt())).orElse(null);
    }

    @Override
    public void uploadFiles(String sessionId, List<MultipartFile> files) throws IOException {
        validateSessionId(sessionId);
        List<MultipartFile> nonEmpty = files.stream().filter(file -> !file.isEmpty()).toList();
        long unstoredBytes = 0;
        for (MultipartFile file : nonEmpty) {
            if (file.getSize() > MAX_FILE_BYTES) {
                throw new UploadLimitException("File exceeds the mobile upload size limit", false);
            }
            unstoredBytes += file.getSize();
        }
        int unstoredFiles = nonEmpty.size();
        long createdAt = reserve(sessionId, unstoredFiles, unstoredBytes);
        try {
            for (MultipartFile file : nonEmpty) {
                storeScan(sessionId, createdAt, file);
                unstoredFiles--;
                unstoredBytes -= file.getSize();
            }
        } finally {
            if (unstoredFiles > 0) {
                release(sessionId, createdAt, unstoredFiles, unstoredBytes);
            }
        }
    }

    /** Counts the batch up front, so uploads through different nodes cannot both pass a limit. */
    private long reserve(String sessionId, int files, long bytes) {
        long now = System.currentTimeMillis();
        List<String> removed = new ArrayList<>();
        try (LockHandle held = acquire()) {
            String stored = storedUsage();
            Map<String, Usage> usage = readUsage(stored);
            Usage session = usage.get(sessionId);
            if (session == null || isExpired(session.createdAt(), now)) {
                throw new IllegalArgumentException("Session not found or expired");
            }
            if (session.fileCount() + files > MAX_FILES_PER_SESSION
                    || session.bytes() + bytes > MAX_SESSION_BYTES) {
                throw new UploadLimitException("Session upload limit reached", false);
            }
            if (totalBytes(usage) + bytes > MAX_TOTAL_BYTES) {
                removeExpired(usage, now, removed);
                stored = writeUsage(stored, usage);
            }
            if (totalBytes(usage) + bytes > MAX_TOTAL_BYTES) {
                throw new UploadLimitException("Mobile upload storage is full", true);
            }
            usage.put(sessionId, session.plus(files, bytes));
            writeUsage(stored, usage);
            return session.createdAt();
        } finally {
            removed.forEach(fileStore::delete);
        }
    }

    private void release(String sessionId, long createdAt, int files, long bytes) {
        try (LockHandle held = acquire()) {
            String stored = storedUsage();
            Map<String, Usage> usage = readUsage(stored);
            Usage session = usage.get(sessionId);
            if (session != null && session.createdAt() == createdAt) {
                usage.put(sessionId, session.plus(-files, -bytes));
                writeUsage(stored, usage);
            }
        } catch (RuntimeException e) {
            log.warn("Upload reservation for session {} not released", sessionId, e);
        }
    }

    private void storeScan(String sessionId, long createdAt, MultipartFile file)
            throws IOException {
        String original = file.getOriginalFilename();
        String name =
                sanitizeFilename(
                        original == null || original.isBlank()
                                ? "upload-" + System.currentTimeMillis()
                                : original);
        String fileId;
        try (InputStream in = file.getInputStream()) {
            fileId = fileStore.store(in, name, FILE_OWNER).fileId();
        }
        boolean kept = false;
        try (LockHandle held = acquire()) {
            Session session = readSession(sessionId).orElse(null);
            // Deleted or replaced mid-upload: the file would count toward no limit.
            if (session == null || session.createdAt() != createdAt) {
                throw new IOException("Session was removed during upload");
            }
            name = uniqueName(name, session.files());
            List<StoredScan> scans = new ArrayList<>(session.files());
            scans.add(new StoredScan(name, file.getSize(), file.getContentType(), fileId, 0));
            writeSession(held, sessionId, session, new Session(createdAt, scans));
            kept = true;
        } finally {
            if (!kept) {
                fileStore.delete(fileId);
            }
        }
        log.info("Uploaded file for session {}: {} ({} bytes)", sessionId, name, file.getSize());
    }

    private static String uniqueName(String name, List<StoredScan> scans) {
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        String candidate = name;
        for (int i = 1; find(scans, candidate).isPresent(); i++) {
            candidate = base + "-" + i + extension;
        }
        return candidate;
    }

    @Override
    public List<FileMetadata> getSessionFiles(String sessionId) {
        return liveSession(sessionId)
                .map(
                        session ->
                                session.files().stream()
                                        .map(
                                                f ->
                                                        new FileMetadata(
                                                                f.name(),
                                                                f.size(),
                                                                f.contentType()))
                                        .toList())
                .orElse(List.of());
    }

    @Override
    public Path getFile(String sessionId, String filename) throws IOException {
        StoredScan scan = claim(sessionId, filename);
        Path copy = null;
        try {
            copy = Files.createTempFile("stirling-pdf-scan-", ".part");
            try (InputStream in = fileStore.retrieve(scan.fileId())) {
                Files.copy(in, copy, StandardCopyOption.REPLACE_EXISTING);
            }
            Download abandoned =
                    downloads.put(downloadKey(sessionId, filename), new Download(scan, copy));
            if (abandoned != null) {
                deleteLocalCopy(abandoned);
            }
            return copy;
        } catch (IOException | RuntimeException e) {
            endDownload(sessionId, new Download(scan, copy), DownloadEnd.RELEASE);
            throw e;
        }
    }

    /** Served once: the first request takes the file, a second is refused. */
    private StoredScan claim(String sessionId, String filename) throws IOException {
        try (LockHandle held = acquire()) {
            Session session = liveSession(sessionId).orElse(null);
            if (session == null) {
                throw new IOException("Session not found: " + sessionId);
            }
            StoredScan scan = find(session.files(), filename).orElse(null);
            if (scan == null) {
                throw new IOException("File not found: " + filename);
            }
            long now = System.currentTimeMillis();
            if (now - scan.claimedAt() < DOWNLOAD_CLAIM_MS) {
                throw new IOException("File already downloaded: " + filename);
            }
            StoredScan claimed = scan.withClaimedAt(now);
            replace(held, sessionId, session, scan, claimed);
            return claimed;
        } catch (UploadLimitException busy) {
            throw new IOException(busy.getMessage(), busy);
        }
    }

    @Override
    public void deleteFileAfterDownload(String sessionId, String filename) {
        endDownload(
                sessionId,
                downloads.remove(downloadKey(sessionId, filename)),
                DownloadEnd.COMPLETE);
    }

    @Override
    public void releaseDownloadClaim(String sessionId, String filename) {
        endDownload(
                sessionId, downloads.remove(downloadKey(sessionId, filename)), DownloadEnd.RELEASE);
    }

    private enum DownloadEnd {
        COMPLETE,
        RELEASE
    }

    // Runs as the response closes, so a failure is logged; the claim then lapses by itself.
    private void endDownload(String sessionId, Download download, DownloadEnd end) {
        if (download == null) {
            return;
        }
        deleteLocalCopy(download);
        StoredScan scan = download.claimed();
        boolean deleteStored = false;
        try (LockHandle held = acquire()) {
            Session session = readSession(sessionId).orElse(null);
            if (session == null || !session.files().contains(scan)) {
                return;
            }
            if (end == DownloadEnd.RELEASE) {
                replace(held, sessionId, session, scan, scan.withClaimedAt(0));
                return;
            }
            replace(held, sessionId, session, scan, null);
            deleteStored = true;
            String stored = storedUsage();
            Map<String, Usage> usage = readUsage(stored);
            usage.computeIfPresent(sessionId, (id, u) -> u.plus(0, -scan.size()));
            writeUsage(stored, usage);
        } catch (RuntimeException e) {
            log.warn("Could not finish download {}/{}", sessionId, scan.name(), e);
        } finally {
            if (deleteStored) {
                fileStore.delete(scan.fileId());
            }
        }
    }

    private static void deleteLocalCopy(Download download) {
        if (download.copy() == null) {
            return;
        }
        try {
            Files.deleteIfExists(download.copy());
        } catch (IOException e) {
            log.warn("Could not delete temporary scan {}", download.copy(), e);
        }
    }

    private static String downloadKey(String sessionId, String filename) {
        return sessionId + "/" + filename;
    }

    @Override
    public void deleteSession(String sessionId) {
        List<String> removed = new ArrayList<>();
        try (LockHandle held = acquire()) {
            String stored = storedUsage();
            Map<String, Usage> usage = readUsage(stored);
            if (!remove(usage, sessionId, session -> true, removed)) {
                throw busy();
            }
            writeUsage(stored, usage);
        } finally {
            removed.forEach(fileStore::delete);
        }
    }

    /** Runs on every node; the lock makes the extra runs find nothing to do. */
    @Override
    // Spring does not look for this on the method being overridden
    @Scheduled(fixedRate = 5 * 60 * 1000)
    public void cleanupExpiredSessions() {
        long now = System.currentTimeMillis();
        dropAbandonedDownloads(now);
        List<String> removed = new ArrayList<>();
        try (LockHandle held = acquire()) {
            String stored = storedUsage();
            Map<String, Usage> usage = readUsage(stored);
            if (removeExpired(usage, now, removed)) {
                writeUsage(stored, usage);
            }
        } catch (RuntimeException e) {
            log.warn("Mobile scanner cleanup skipped: {}", e.getMessage());
        } finally {
            removed.forEach(fileStore::delete);
        }
    }

    // A response that never started streaming never reports its end.
    private void dropAbandonedDownloads(long now) {
        downloads.forEach(
                (key, download) -> {
                    if (isExpired(download.claimed().claimedAt(), now)
                            && downloads.remove(key, download)) {
                        deleteLocalCopy(download);
                    }
                });
    }

    @Override
    public long remainingSessionBytes(String sessionId) {
        if (sessionId == null) {
            return -1;
        }
        Usage session = readUsage(storedUsage()).get(sessionId);
        return session == null || isExpired(session.createdAt(), System.currentTimeMillis())
                ? -1
                : MAX_SESSION_BYTES - session.bytes();
    }

    // Callers of the helpers below that change state hold the lock. They collect the stored files
    // to delete afterwards, since slow deletes could outlast the lock.

    private boolean removeExpired(Map<String, Usage> usage, long now, List<String> removed) {
        List<String> ids =
                usage.entrySet().stream()
                        .filter(e -> isExpired(e.getValue().createdAt(), now))
                        .map(Map.Entry::getKey)
                        .toList();
        ids.forEach(id -> remove(usage, id, s -> isExpired(s.createdAt(), now), removed));
        return !ids.isEmpty();
    }

    /** False, changing nothing, when another node has since changed or replaced the session. */
    private boolean remove(
            Map<String, Usage> usage,
            String sessionId,
            Predicate<Session> removable,
            List<String> removed) {
        Session session = readSession(sessionId).orElse(null);
        if (session != null) {
            if (!removable.test(session) || !swapSession(sessionId, session, null)) {
                return false;
            }
            session.files().forEach(scan -> removed.add(scan.fileId()));
            log.info("Deleted session: {}", sessionId);
        }
        usage.remove(sessionId);
        return true;
    }

    private void replace(
            LockHandle held,
            String sessionId,
            Session session,
            StoredScan old,
            StoredScan updated) {
        List<StoredScan> scans = new ArrayList<>(session.files());
        int at = scans.indexOf(old);
        if (updated == null) {
            scans.remove(at);
        } else {
            scans.set(at, updated);
        }
        writeSession(held, sessionId, session, new Session(session.createdAt(), scans));
    }

    private static Optional<StoredScan> find(List<StoredScan> scans, String name) {
        return scans.stream().filter(scan -> scan.name().equals(name)).findFirst();
    }

    private Optional<Session> liveSession(String sessionId) {
        long now = System.currentTimeMillis();
        return readSession(sessionId).filter(session -> !isExpired(session.createdAt(), now));
    }

    private Optional<Session> readSession(String sessionId) {
        return cache.get(NAMESPACE, SESSION_KEY + sessionId)
                .map(json -> mapper.readValue(json, Session.class));
    }

    /** Refused if the lock ran out or the session is no longer {@code old}. */
    private void writeSession(LockHandle held, String sessionId, Session old, Session updated) {
        if (!held.renew(LOCK_LEASE) || !swapSession(sessionId, old, updated)) {
            throw busy();
        }
    }

    private static UploadLimitException busy() {
        return new UploadLimitException("Mobile upload is busy, try again", true);
    }

    private boolean swapSession(String sessionId, Session old, Session updated) {
        return cache.replace(
                NAMESPACE, SESSION_KEY + sessionId, toJson(old), toJson(updated), STATE_TTL);
    }

    private String toJson(Session session) {
        return session == null ? null : mapper.writeValueAsString(session);
    }

    private String storedUsage() {
        return cache.get(NAMESPACE, USAGE_KEY).orElse(null);
    }

    private Map<String, Usage> readUsage(String stored) {
        return stored == null ? new HashMap<>() : mapper.readValue(stored, USAGE_TYPE);
    }

    /**
     * Refused if another node has written since {@code stored} was read, as the lock can run out.
     */
    private String writeUsage(String stored, Map<String, Usage> usage) {
        String updated = mapper.writeValueAsString(usage);
        if (!cache.replace(NAMESPACE, USAGE_KEY, stored, updated, STATE_TTL)) {
            throw busy();
        }
        return updated;
    }

    private static long totalBytes(Map<String, Usage> usage) {
        return usage.values().stream().mapToLong(Usage::bytes).sum();
    }

    private static boolean isExpired(long createdAt, long now) {
        return now - createdAt > SESSION_TIMEOUT_MS;
    }

    private static SessionInfo info(String sessionId, long createdAt) {
        return new SessionInfo(
                sessionId, createdAt, createdAt + SESSION_TIMEOUT_MS, SESSION_TIMEOUT_MS);
    }

    private LockHandle acquire() {
        long deadline = System.currentTimeMillis() + LOCK_WAIT_MS;
        while (true) {
            Optional<LockHandle> held = lock.tryAcquire(NAMESPACE, LOCK_LEASE);
            if (held.isPresent()) {
                return held.get();
            }
            if (System.currentTimeMillis() > deadline) {
                throw busy();
            }
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new UploadLimitException("Mobile upload was interrupted", true);
            }
        }
    }
}
