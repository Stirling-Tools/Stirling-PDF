package stirling.software.common.service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.locks.LockSupport;
import java.util.function.UnaryOperator;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import lombok.With;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.DistributedLock;
import stirling.software.common.cluster.DistributedLock.LockHandle;
import stirling.software.common.cluster.FileStore;
import stirling.software.common.cluster.KeyValueCache;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/** Shares scanner sessions between nodes, as the phone and desktop often reach different ones. */
@Slf4j
@Service
@Primary
@ConditionalOnProperty(name = "cluster.enabled", havingValue = "true")
public class ClusterMobileScannerService extends MobileScannerService {

    private static final String NAMESPACE = "mobile-scanner";
    private static final String STORED_BYTES = "stored-bytes";
    private static final String SESSIONS = "mobile-scanner-session";
    // Outlives the session, so the cleanup can still find its files
    private static final Duration STATE_TTL = Duration.ofDays(1);
    private static final Duration LOCK_LEASE = Duration.ofSeconds(30);

    /** {@code claimed} once a desktop has started downloading it. */
    record Scan(long size, String contentType, String fileId, @With boolean claimed) {}

    /** Scans are keyed by name. {@code fileCount} is every upload: a download keeps its slot. */
    record Session(long createdAt, int fileCount, Map<String, Scan> scans) {
        long storedBytes() {
            return scans.values().stream().mapToLong(Scan::size).sum();
        }
    }

    private final KeyValueCache cache;
    private final DistributedLock lock;
    private final FileStore fileStore;
    private final ObjectMapper mapper;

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
        deleteSession(sessionId);
        try (LockHandle held = acquireLock()) {
            if (readStoredBytes().size() >= MAX_ACTIVE_SESSIONS) {
                throw new UploadLimitException("Too many active mobile upload sessions", true);
            }
            save(held, sessionId, new Session(System.currentTimeMillis(), 0, Map.of()));
        }
        return validateSession(sessionId);
    }

    @Override
    public SessionInfo validateSession(String sessionId) {
        long timeout = SESSION_TIMEOUT_MS;
        return liveSession(sessionId)
                .map(Session::createdAt)
                .map(start -> new SessionInfo(sessionId, start, start + timeout, timeout))
                .orElse(null);
    }

    /** Stores the whole batch or none of it. */
    @Override
    public void uploadFiles(String sessionId, List<MultipartFile> files) throws IOException {
        validateSessionId(sessionId);
        List<MultipartFile> batch = files.stream().filter(file -> !file.isEmpty()).toList();
        if (batch.stream().anyMatch(file -> file.getSize() > MAX_FILE_BYTES)) {
            throw new UploadLimitException("File exceeds the mobile upload size limit", false);
        }
        sessionWithRoomFor(sessionId, batch);
        Map<MultipartFile, Scan> stored = new LinkedHashMap<>();
        try {
            for (MultipartFile file : batch) {
                stored.put(file, store(file));
            }
            try (LockHandle held = acquireLock()) {
                // Checked again: uploads through other nodes may have taken the room
                Session session = sessionWithRoomFor(sessionId, batch);
                stored.forEach((file, scan) -> addScan(session, file, scan));
                int fileCount = session.fileCount() + batch.size();
                save(held, sessionId, new Session(session.createdAt(), fileCount, session.scans()));
            }
        } catch (IOException | RuntimeException e) {
            stored.values().forEach(this::deleteStored);
            throw e;
        }
    }

    private Session sessionWithRoomFor(String sessionId, List<MultipartFile> batch) {
        Session session = liveSession(sessionId).orElse(null);
        if (session == null) {
            throw new IllegalArgumentException("Session not found or expired");
        }
        long batchBytes = batch.stream().mapToLong(MultipartFile::getSize).sum();
        if (session.fileCount() + batch.size() > MAX_FILES_PER_SESSION
                || session.storedBytes() + batchBytes > MAX_SESSION_BYTES) {
            throw new UploadLimitException("Session upload limit reached", false);
        }
        long totalBytes = readStoredBytes().values().stream().mapToLong(Long::longValue).sum();
        if (totalBytes + batchBytes > MAX_TOTAL_BYTES) {
            throw new UploadLimitException("Mobile upload storage is full", true);
        }
        return session;
    }

    private Scan store(MultipartFile file) throws IOException {
        try (InputStream in = file.getInputStream()) {
            // Not a user's name, so a job cannot take a scan as its input by file id
            String fileId = fileStore.store(in, "scan", "mobile-scanner:").fileId();
            return new Scan(file.getSize(), file.getContentType(), fileId, false);
        }
    }

    private void addScan(Session session, MultipartFile file, Scan scan) {
        String base = sanitizeFilename(Objects.requireNonNullElse(file.getOriginalFilename(), ""));
        String name = base;
        for (int i = 1; session.scans().containsKey(name); i++) {
            name = i + "-" + base;
        }
        session.scans().put(name, scan);
    }

    @Override
    public List<FileMetadata> getSessionFiles(String sessionId) {
        List<FileMetadata> files = new ArrayList<>();
        Map<String, Scan> scans = liveSession(sessionId).map(Session::scans).orElse(Map.of());
        scans.forEach(
                (name, scan) -> files.add(new FileMetadata(name, scan.size(), scan.contentType())));
        return files;
    }

    /** Served once: the first request claims the scan, a second is refused. */
    @Override
    public Path getFile(String sessionId, String filename) throws IOException {
        Scan scan = changeScan(sessionId, filename, false, found -> found.withClaimed(true));
        try (InputStream in = fileStore.retrieve(scan.fileId())) {
            // The parent class cleans this directory up if the download never ends
            Path copy = getSafeFilePath(sessionId, filename);
            Files.createDirectories(copy.getParent());
            Files.copy(in, copy, StandardCopyOption.REPLACE_EXISTING);
            return copy;
        } catch (IOException | RuntimeException e) {
            releaseDownloadClaim(sessionId, filename);
            throw e;
        }
    }

    @Override
    public void deleteFileAfterDownload(String sessionId, String filename) {
        endDownload(sessionId, filename, scan -> null).ifPresent(this::deleteStored);
    }

    @Override
    public void releaseDownloadClaim(String sessionId, String filename) {
        endDownload(sessionId, filename, scan -> scan.withClaimed(false));
    }

    /** Runs as the response closes, so a failure is only logged. */
    private Optional<Scan> endDownload(
            String sessionId, String filename, UnaryOperator<Scan> change) {
        try {
            Files.deleteIfExists(getSafeFilePath(sessionId, filename));
            return Optional.of(changeScan(sessionId, filename, true, change));
        } catch (IOException | RuntimeException e) {
            log.warn("Download {}/{} not finished: {}", sessionId, filename, e.getMessage());
            return Optional.empty();
        }
    }

    /** Refused unless the scan is {@code claimed} as given. A null {@code change} removes it. */
    private Scan changeScan(
            String sessionId, String filename, boolean claimed, UnaryOperator<Scan> change)
            throws IOException {
        try (LockHandle held = acquireLock()) {
            Session session = liveSession(sessionId).orElse(null);
            Scan scan = session == null ? null : session.scans().get(filename);
            if (scan == null || scan.claimed() != claimed) {
                throw new IOException("File not found or already downloaded: " + filename);
            }
            session.scans().computeIfPresent(filename, (name, found) -> change.apply(found));
            save(held, sessionId, session);
            return scan;
        }
    }

    @Override
    public void deleteSession(String sessionId) {
        Optional<Session> session;
        try (LockHandle held = acquireLock()) {
            session = readSession(sessionId);
            Map<String, Long> storedBytes = readStoredBytes();
            storedBytes.remove(sessionId);
            write(NAMESPACE, STORED_BYTES, storedBytes);
            cache.evict(SESSIONS, sessionId);
        }
        session.ifPresent(old -> old.scans().values().forEach(this::deleteStored));
    }

    /** Often, as an expired session counts toward the limits until this removes it. */
    @Scheduled(fixedRate = 60_000)
    void deleteExpiredSessions() {
        readStoredBytes().keySet().stream()
                .filter(sessionId -> liveSession(sessionId).isEmpty())
                .forEach(this::deleteSession);
    }

    @Override
    public long remainingSessionBytes(String sessionId) {
        return liveSession(sessionId).map(s -> MAX_SESSION_BYTES - s.storedBytes()).orElse(-1L);
    }

    private Optional<Session> liveSession(String sessionId) {
        long oldest = System.currentTimeMillis() - SESSION_TIMEOUT_MS;
        return readSession(sessionId).filter(session -> session.createdAt() >= oldest);
    }

    private Optional<Session> readSession(String sessionId) {
        return cache.get(SESSIONS, sessionId).map(json -> mapper.readValue(json, Session.class));
    }

    private Map<String, Long> readStoredBytes() {
        return cache.get(NAMESPACE, STORED_BYTES)
                .map(json -> mapper.readValue(json, new TypeReference<Map<String, Long>>() {}))
                .orElseGet(HashMap::new);
    }

    private void save(LockHandle held, String sessionId, Session session) {
        if (!held.renew(LOCK_LEASE)) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Lock ran out");
        }
        // Session first: the cleanup deletes an id that has stored bytes but no session
        write(SESSIONS, sessionId, session);
        Map<String, Long> storedBytes = readStoredBytes();
        storedBytes.put(sessionId, session.storedBytes());
        write(NAMESPACE, STORED_BYTES, storedBytes);
    }

    private void write(String namespace, String key, Object value) {
        cache.put(namespace, key, mapper.writeValueAsString(value), STATE_TTL);
    }

    private void deleteStored(Scan scan) {
        fileStore.delete(scan.fileId());
    }

    /** One lock for all sessions, as they share limits. Waits up to 5 seconds. */
    private LockHandle acquireLock() {
        Optional<LockHandle> held = lock.tryAcquire(NAMESPACE, LOCK_LEASE);
        for (int retry = 0; held.isEmpty() && retry < 250; retry++) {
            LockSupport.parkNanos(Duration.ofMillis(20).toNanos());
            held = lock.tryAcquire(NAMESPACE, LOCK_LEASE);
        }
        return held.orElseThrow(() -> new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE));
    }
}
