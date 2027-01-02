package stirling.software.common.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.common.cluster.FileStore;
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

    private final InProcessKeyValueCache cache = new InProcessKeyValueCache();
    private ClusterMobileScannerService desktopNode;
    private ClusterMobileScannerService phoneNode;

    @BeforeEach
    void setUp() throws IOException {
        InProcessDistributedLock lock = new InProcessDistributedLock();
        FileStore files = new LocalDiskFileStore(storage.toString());
        desktopNode = new ClusterMobileScannerService(cache, lock, files, new ObjectMapper());
        phoneNode = new ClusterMobileScannerService(cache, lock, files, new ObjectMapper());
        desktopNode.createSession(SESSION);
    }

    @Test
    void phoneAndDesktopOnDifferentNodesShareTheSession() throws IOException {
        assertThat(phoneNode.validateSession(SESSION)).isNotNull();
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one"), scan("a.jpg", "two")));
        assertThat(fileNames()).containsExactly("a.jpg", "1-a.jpg");

        Path copy = desktopNode.getFile(SESSION, "1-a.jpg");
        assertThat(copy).hasContent("two");
        assertThatThrownBy(() -> phoneNode.getFile(SESSION, "1-a.jpg"))
                .isInstanceOf(IOException.class);

        desktopNode.deleteFileAfterDownload(SESSION, "1-a.jpg");
        assertThat(copy).doesNotExist();
        assertThat(fileNames()).containsExactly("a.jpg");
        assertThat(storedFiles()).isEqualTo(1);
    }

    @Test
    void interruptedDownloadCanBeRetriedOnAnotherNode() throws IOException {
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));

        Path copy = desktopNode.getFile(SESSION, "a.jpg");
        desktopNode.releaseDownloadClaim(SESSION, "a.jpg");

        assertThat(copy).doesNotExist();
        assertThat(phoneNode.getFile(SESSION, "a.jpg")).hasContent("one");
    }

    @Test
    void unknownSessionIsRefused() {
        assertThat(phoneNode.validateSession("other")).isNull();
        assertThat(phoneNode.remainingSessionBytes("other")).isEqualTo(-1);
        assertThatThrownBy(() -> phoneNode.uploadFiles("other", List.of(scan("a.jpg", "one"))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> desktopNode.createSession("../etc"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void sessionLimitsCountUploadsThroughEveryNode() throws IOException {
        long before = phoneNode.remainingSessionBytes(SESSION);
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "12345")));
        assertThat(desktopNode.remainingSessionBytes(SESSION)).isEqualTo(before - 5);
        desktopNode.getFile(SESSION, "a.jpg");
        desktopNode.deleteFileAfterDownload(SESSION, "a.jpg");
        assertThat(desktopNode.remainingSessionBytes(SESSION)).isEqualTo(before);

        List<MultipartFile> tooMany =
                Stream.<MultipartFile>generate(() -> scan("b.jpg", "x")).limit(500).toList();
        assertThatThrownBy(() -> desktopNode.uploadFiles(SESSION, tooMany))
                .isInstanceOf(UploadLimitException.class);
        assertThat(storedFiles()).isZero();
    }

    @Test
    void totalLimitCountsEverySession() {
        String full = "{\"other\":" + MobileScannerService.MAX_TOTAL_BYTES + "}";
        cache.put("mobile-scanner", "stored-bytes", full, Duration.ofMinutes(5));

        assertThatThrownBy(() -> phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one"))))
                .isInstanceOf(UploadLimitException.class);
    }

    @Test
    void deletedSessionTakesItsFilesWithIt() throws IOException {
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        phoneNode.deleteSession(SESSION);
        assertThat(desktopNode.validateSession(SESSION)).isNull();
        assertThat(storedFiles()).isZero();
    }

    @Test
    void onlyExpiredSessionsAreCleanedUp() throws IOException {
        phoneNode.uploadFiles(SESSION, List.of(scan("a.jpg", "one")));
        phoneNode.deleteExpiredSessions();
        assertThat(fileNames()).containsExactly("a.jpg");

        String json = cache.get("mobile-scanner-session", SESSION).orElseThrow();
        String expired = json.replaceAll("\"createdAt\":\\d+", "\"createdAt\":1");
        cache.put("mobile-scanner-session", SESSION, expired, Duration.ofMinutes(5));
        assertThat(fileNames()).isEmpty();
        phoneNode.deleteExpiredSessions();
        assertThat(storedFiles()).isZero();
        assertThat(cache.get("mobile-scanner", "stored-bytes")).contains("{}");
    }

    @Test
    void storedScansBelongToNoUserSoAJobCannotReadThem() throws IOException {
        phoneNode.uploadFiles(SESSION, List.of(scan("one.jpg", "one")));
        try (Stream<Path> paths = Files.walk(storage)) {
            assertThat(paths.filter(path -> path.toString().endsWith(".owner")))
                    .singleElement()
                    .satisfies(owner -> assertThat(owner).hasContent("mobile-scanner:"));
        }
    }

    private List<String> fileNames() {
        return desktopNode.getSessionFiles(SESSION).stream()
                .map(FileMetadata::getFilename)
                .toList();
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
