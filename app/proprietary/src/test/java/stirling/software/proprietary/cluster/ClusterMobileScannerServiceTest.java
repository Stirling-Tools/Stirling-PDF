package stirling.software.proprietary.cluster;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.common.cluster.DistributedLock;
import stirling.software.common.cluster.DistributedLock.LockHandle;
import stirling.software.common.cluster.KeyValueCache;
import stirling.software.common.cluster.inprocess.InProcessDistributedLock;
import stirling.software.common.cluster.inprocess.InProcessKeyValueCache;
import stirling.software.common.cluster.inprocess.LocalDiskFileStore;
import stirling.software.common.service.MobileScannerService.FileMetadata;
import stirling.software.common.service.MobileScannerService.UploadLimitException;

import tools.jackson.databind.ObjectMapper;

/** Two service instances over the same stores stand in for two nodes. */
class ClusterMobileScannerServiceTest {

    private static final String SESSION = "session-1";

    @TempDir Path storage;

    private final ObjectMapper mapper = new ObjectMapper();
    private InProcessKeyValueCache cache;
    private ClusterMobileScannerService desktopNode;
    private ClusterMobileScannerService phoneNode;

    @BeforeEach
    void setUp() throws IOException {
        cache = new InProcessKeyValueCache();
        InProcessDistributedLock lock = new InProcessDistributedLock();
        LocalDiskFileStore files = new LocalDiskFileStore(storage.toString());
        desktopNode = new ClusterMobileScannerService(cache, lock, files, mapper);
        phoneNode = new ClusterMobileScannerService(cache, lock, files, mapper);
    }

    @Test
    void phoneAndDesktopOnDifferentNodes_shareTheSession() throws IOException {
        desktopNode.createSession(SESSION);
        assertThat(phoneNode.validateSession(SESSION)).isNotNull();
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one"), scan("a.jpg", "two")));

        assertThat(desktopNode.getSessionFiles(SESSION))
                .extracting(FileMetadata::getFilename)
                .containsExactly("a.jpg", "a-1.jpg");
        Path copy = desktopNode.getFile(SESSION, "a-1.jpg");
        assertThat(copy).hasContent("two");
        assertThatThrownBy(() -> phoneNode.getFile(SESSION, "a-1.jpg"))
                .isInstanceOf(IOException.class);

        desktopNode.deleteFileAfterDownload(SESSION, "a-1.jpg");
        assertThat(copy).doesNotExist();
        assertThat(phoneNode.getSessionFiles(SESSION))
                .extracting(FileMetadata::getFilename)
                .containsExactly("a.jpg");
    }

    @Test
    void interruptedDownload_canBeRetriedOnAnotherNode() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));

        Path copy = desktopNode.getFile(SESSION, "a.jpg");
        desktopNode.releaseDownloadClaim(SESSION, "a.jpg");

        assertThat(copy).doesNotExist();
        assertThat(phoneNode.getFile(SESSION, "a.jpg")).hasContent("one");
    }

    @Test
    void downloadWhoseNodeStopped_canBeRetriedLater() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        Path first = desktopNode.getFile(SESSION, "a.jpg");
        ageClaim(ClusterMobileScannerService.DOWNLOAD_CLAIM_MS);

        assertThat(phoneNode.getFile(SESSION, "a.jpg")).hasContent("one");

        // The first response ending late must not end the retry's download.
        desktopNode.deleteFileAfterDownload(SESSION, "a.jpg");
        assertThat(first).doesNotExist();
        assertThat(phoneNode.getSessionFiles(SESSION)).hasSize(1);
        phoneNode.deleteFileAfterDownload(SESSION, "a.jpg");
        assertThat(phoneNode.getSessionFiles(SESSION)).isEmpty();
        assertThat(storedFiles()).isZero();
    }

    @Test
    void slowDownload_keepsItsClaimForAsLongAsTheDesktopWaits() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        desktopNode.getFile(SESSION, "a.jpg");
        ageClaim(Duration.ofMinutes(5).toMillis());

        assertThatThrownBy(() -> desktopNode.getFile(SESSION, "a.jpg"))
                .isInstanceOf(IOException.class);
    }

    @Test
    void abandonedDownload_retriedOnTheSameNode_leavesNoLocalCopy() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        Path first = desktopNode.getFile(SESSION, "a.jpg");
        ageClaim(ClusterMobileScannerService.DOWNLOAD_CLAIM_MS);

        Path retry = desktopNode.getFile(SESSION, "a.jpg");
        assertThat(first).doesNotExist();
        assertThat(retry).hasContent("one");
        desktopNode.deleteFileAfterDownload(SESSION, "a.jpg");
        assertThat(retry).doesNotExist();
        assertThat(storedFiles()).isZero();
    }

    @Test
    void sessionReplacedDuringADownload_keepsTheNewScanAndDropsTheLocalCopy() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        Path copy = desktopNode.getFile(SESSION, "a.jpg");

        phoneNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "two")));
        phoneNode.getFile(SESSION, "a.jpg");
        desktopNode.deleteFileAfterDownload(SESSION, "a.jpg");

        assertThat(copy).doesNotExist();
        assertThat(desktopNode.getSessionFiles(SESSION)).hasSize(1);
    }

    @Test
    void uploadThatOutlastsItsLock_cannotOverwriteAnotherNodesScan() throws IOException {
        desktopNode.createSession(SESSION);
        AtomicBoolean stall = new AtomicBoolean();
        LocalDiskFileStore files = new LocalDiskFileStore(storage.toString());
        DistributedLock expiring =
                (key, lease) ->
                        Optional.of(
                                new LockHandle() {
                                    @Override
                                    public void release() {}

                                    @Override
                                    public boolean renew(Duration time) {
                                        return !stall.get();
                                    }
                                });
        KeyValueCache slow = mock(KeyValueCache.class, delegatesTo(cache));
        doAnswer(
                        read -> {
                            Object before = cache.get("mobile-scanner", "session:" + SESSION);
                            phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
                            stall.set(true);
                            return before;
                        })
                .when(slow)
                .get("mobile-scanner", "session:" + SESSION);
        ClusterMobileScannerService stalled =
                new ClusterMobileScannerService(slow, expiring, files, mapper);

        assertThatThrownBy(() -> stalled.uploadFiles(SESSION, List.of(scan("b.jpg", "two"))))
                .isInstanceOf(UploadLimitException.class);

        assertThat(desktopNode.getSessionFiles(SESSION))
                .extracting(FileMetadata::getFilename)
                .containsExactly("a.jpg");
        assertThat(storedFiles()).isEqualTo(1);
    }

    @Test
    void pauseAfterTheLockCheck_cannotOverwriteAnotherNodesScan() throws IOException {
        desktopNode.createSession(SESSION);
        ClusterMobileScannerService stalled =
                stalledAfterReading(
                        () -> phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one"))));

        assertThatThrownBy(() -> stalled.uploadFiles(SESSION, List.of(scan("b.jpg", "two"))))
                .isInstanceOf(UploadLimitException.class);

        assertThat(desktopNode.getSessionFiles(SESSION))
                .extracting(FileMetadata::getFilename)
                .containsExactly("a.jpg");
        assertThat(storedFiles()).isEqualTo(1);
    }

    @Test
    void stalledCleanup_leavesASessionStartedSinceAlone() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("old.jpg", "one")));
        backdate();
        ClusterMobileScannerService stalled =
                stalledAfterReading(
                        () -> {
                            desktopNode.createSession(SESSION);
                            phoneNode.uploadFiles(SESSION, List.of(scan("new.jpg", "two")));
                        });

        stalled.cleanupExpiredSessions();

        assertThat(desktopNode.getSessionFiles(SESSION))
                .extracting(FileMetadata::getFilename)
                .containsExactly("new.jpg");
        assertThat(storedFiles()).isEqualTo(1);
    }

    @Test
    void storedScans_belongToNoUserSoAJobCannotReadThem() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("one.jpg", "one")));
        try (Stream<Path> paths = Files.walk(storage)) {
            assertThat(paths.filter(path -> path.toString().endsWith(".owner")))
                    .singleElement()
                    .satisfies(
                            owner ->
                                    assertThat(owner)
                                            .hasContent(ClusterMobileScannerService.FILE_OWNER));
        }
    }

    @Test
    void stalledDelete_isRefusedAndTheSessionStaysUsable() throws IOException {
        desktopNode.createSession(SESSION);
        ClusterMobileScannerService stalled =
                stalledAfterReading(
                        () -> phoneNode.uploadFiles(SESSION, List.of(scan("one.jpg", "one"))));

        assertThatThrownBy(() -> stalled.deleteSession(SESSION))
                .isInstanceOf(UploadLimitException.class);

        phoneNode.uploadFiles(SESSION, List.of(scan("two.jpg", "two")));
        assertThat(desktopNode.getSessionFiles(SESSION)).hasSize(2);
    }

    @Test
    void refusedReplacement_keepsTheEarlierScans() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("one.jpg", "one")));
        ClusterMobileScannerService stalled =
                stalledAfterReading(
                        () -> phoneNode.uploadFiles(SESSION, List.of(scan("two.jpg", "two"))));

        assertThatThrownBy(() -> stalled.createSession(SESSION))
                .isInstanceOf(UploadLimitException.class);

        assertThat(desktopNode.getSessionFiles(SESSION)).hasSize(2);
        assertThat(storedFiles()).isEqualTo(2);
    }

    @Test
    void stalledUpload_doesNotForgetASessionStartedSince() throws IOException {
        desktopNode.createSession(SESSION);
        ClusterMobileScannerService stalled =
                stalledAfterReading("usage", () -> desktopNode.createSession("session-2"));

        assertThatThrownBy(() -> stalled.uploadFiles(SESSION, List.of(scan("a.jpg", "one"))))
                .isInstanceOf(UploadLimitException.class);

        phoneNode.uploadFiles("session-2", List.of(scan("b.jpg", "two")));
        assertThat(desktopNode.getSessionFiles("session-2")).hasSize(1);
    }

    private interface Work {
        void run() throws IOException;
    }

    /** A node whose lock looks fine, but where others act right after it reads the session. */
    private ClusterMobileScannerService stalledAfterReading(Work others) throws IOException {
        return stalledAfterReading("session:" + SESSION, others);
    }

    private ClusterMobileScannerService stalledAfterReading(String key, Work others)
            throws IOException {
        KeyValueCache slow = mock(KeyValueCache.class, delegatesTo(cache));
        doAnswer(
                        read -> {
                            Object before = cache.get("mobile-scanner", key);
                            others.run();
                            return before;
                        })
                .when(slow)
                .get("mobile-scanner", key);
        return new ClusterMobileScannerService(
                slow,
                new InProcessDistributedLock(),
                new LocalDiskFileStore(storage.toString()),
                mapper);
    }

    @Test
    void unknownSession_isRefused() {
        assertThat(phoneNode.validateSession(SESSION)).isNull();
        assertThat(phoneNode.remainingSessionBytes(SESSION)).isEqualTo(-1);
        assertThatThrownBy(() -> phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one"))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> desktopNode.createSession("../etc"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void sessionSizeLimit_countsUploadsThroughEveryNode() throws IOException {
        desktopNode.createSession(SESSION);
        long before = phoneNode.remainingSessionBytes(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "12345")));
        assertThat(desktopNode.remainingSessionBytes(SESSION)).isEqualTo(before - 5);

        List<MultipartFile> tooMany =
                Stream.<MultipartFile>generate(() -> scan("b.jpg", "x")).limit(500).toList();
        assertThatThrownBy(() -> desktopNode.uploadFiles(SESSION, tooMany))
                .isInstanceOf(UploadLimitException.class);
        assertThat(desktopNode.getSessionFiles(SESSION)).hasSize(1);
    }

    @Test
    void deletingOrExpiring_removesTheStoredFiles() throws IOException {
        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        phoneNode.deleteSession(SESSION);
        assertThat(desktopNode.validateSession(SESSION)).isNull();
        assertThat(storedFiles()).isZero();

        desktopNode.createSession(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        backdate();
        assertThat(phoneNode.getSessionFiles(SESSION)).isEmpty();
        phoneNode.cleanupExpiredSessions();
        assertThat(storedFiles()).isZero();
        assertThat(cache.get("mobile-scanner", "usage")).contains("{}");
    }

    @Test
    void expiredSessionsAreCleanedUpOnASchedule() {
        ScheduledAnnotationBeanPostProcessor scheduling =
                new ScheduledAnnotationBeanPostProcessor();
        scheduling.postProcessAfterInitialization(phoneNode, "scanner");
        assertThat(scheduling.getScheduledTasks()).hasSize(1);
    }

    private void ageClaim(long ageMs) {
        // Claims are told apart by their time, so a retry must not start in the same millisecond
        long claimed = System.currentTimeMillis();
        while (System.currentTimeMillis() == claimed) {
            Thread.onSpinWait();
        }
        String key = "session:" + SESSION;
        String json = cache.get("mobile-scanner", key).orElseThrow();
        String claimedAt = "\"claimedAt\":" + (System.currentTimeMillis() - ageMs);
        String old = json.replaceAll("\"claimedAt\":\\d+", claimedAt);
        cache.put("mobile-scanner", key, old, Duration.ofMinutes(5));
    }

    private void backdate() {
        for (String key : List.of("usage", "session:" + SESSION)) {
            String json = cache.get("mobile-scanner", key).orElseThrow();
            String old = json.replaceAll("\"createdAt\":\\d+", "\"createdAt\":1");
            cache.put("mobile-scanner", key, old, Duration.ofMinutes(5));
        }
    }

    private long storedFiles() throws IOException {
        try (Stream<Path> paths = Files.walk(storage)) {
            return paths.filter(Files::isRegularFile)
                    .filter(path -> !path.toString().endsWith(".owner"))
                    .count();
        }
    }

    private static MockMultipartFile scan(String name, String content) {
        return new MockMultipartFile("files", name, "image/jpeg", content.getBytes());
    }
}
