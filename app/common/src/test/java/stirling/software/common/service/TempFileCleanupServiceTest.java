package stirling.software.common.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;

/** Tests for the TempFileCleanupService, focusing on its pattern-matching and cleanup logic. */
public class TempFileCleanupServiceTest {

    @TempDir Path tempDir;

    @Mock private TempFileRegistry registry;

    @Mock private TempFileManager tempFileManager;

    @Mock private ApplicationProperties applicationProperties;

    @Mock private ApplicationProperties.System system;

    @Mock private ApplicationProperties.TempFileManagement tempFileManagement;

    @Mock private TaskScheduler scheduler;

    @InjectMocks private TempFileCleanupService cleanupService;

    private Path systemTempDir;
    private Path customTempDir;
    private Path libreOfficeTempDir;

    @BeforeEach
    public void setup() throws IOException {
        MockitoAnnotations.openMocks(this);

        // Create test directories
        systemTempDir = tempDir.resolve("systemTemp");
        customTempDir = tempDir.resolve("customTemp");
        libreOfficeTempDir = tempDir.resolve("libreOfficeTemp");

        Files.createDirectories(systemTempDir);
        Files.createDirectories(customTempDir);
        Files.createDirectories(libreOfficeTempDir);

        // Configure ApplicationProperties mocks
        when(applicationProperties.getSystem()).thenReturn(system);
        when(system.getTempFileManagement()).thenReturn(tempFileManagement);
        when(tempFileManagement.getBaseTmpDir()).thenReturn(customTempDir.toString());
        when(tempFileManagement.getSystemTempDir()).thenReturn(systemTempDir.toString());
        when(tempFileManagement.isStartupCleanup()).thenReturn(false);
        when(tempFileManagement.isCleanupSystemTemp()).thenReturn(false);
        when(tempFileManagement.getCleanupIntervalMinutes()).thenReturn(30L);

        // Set machineType using reflection (still needed for this field)
        ReflectionTestUtils.setField(cleanupService, "machineType", "Standard");

        when(tempFileManager.getMaxAgeMillis()).thenReturn(3600000L); // 1 hour
    }

    @Test
    public void ensureScheduled_registersSweepOnce() {
        cleanupService.ensureScheduled();
        cleanupService.ensureScheduled();

        verify(scheduler, times(1))
                .scheduleAtFixedRate(
                        any(Runnable.class),
                        any(Instant.class),
                        org.mockito.ArgumentMatchers.eq(Duration.ofMinutes(30)));
    }

    @Test
    public void testScheduledCleanup_RegisteredFiles() {
        // Arrange
        when(tempFileManager.cleanupOldTempFiles(anyLong())).thenReturn(5); // 5 files deleted
        Set<Path> registeredDirs = new HashSet<>();
        registeredDirs.add(tempDir.resolve("registeredDir"));
        when(registry.getTempDirectories()).thenReturn(registeredDirs);

        // Act
        cleanupService.scheduledCleanup();

        // Assert
        verify(tempFileManager).cleanupOldTempFiles(anyLong());
        verify(registry, times(1)).getTempDirectories();
    }

    @Test
    public void testCleanupTempFilePatterns() throws IOException {
        Path ourTempFile1 = file(systemTempDir, "output_123.pdf", MINUTE, false);
        Path ourTempFile2 = file(systemTempDir, "compressedPDF456.pdf", MINUTE, false);
        Path ourTempFile3 = file(customTempDir, "stirling-pdf-789.tmp", MINUTE, false);
        Path ourTempFile4 = file(customTempDir, "pdf-save-123-456.tmp", MINUTE, false);
        Path ourTempFile5 = file(libreOfficeTempDir, "input_file.pdf", MINUTE, false);
        Path oldTempFile = file(systemTempDir, "output_old.pdf", 5_000_000, false);

        // System temp files are only cleaned in container mode
        Path sysTempFile1 = file(systemTempDir, "lu123abc.tmp", 2 * HOUR, false);
        Path sysTempFile2 = file(customTempDir, "ocr_process123", 2 * HOUR, false);
        Path sysTempFile3 = file(customTempDir, "tmp_upload.tmp", 2 * HOUR, false);

        Path jettyFile1 = file(systemTempDir, "jetty-123.tmp", 2 * HOUR, false);
        Path jettyFile2 = file(systemTempDir, "something-with-jetty-inside.tmp", 2 * HOUR, false);
        Path regularFile = file(systemTempDir, "important.txt", 2 * HOUR, true);

        Path nestedDir = Files.createDirectories(systemTempDir.resolve("nested"));
        Path nestedOld = file(nestedDir, "output_nested_old.pdf", 2 * HOUR, false);
        Path emptyFile = file(systemTempDir, "empty.tmp", 6 * MINUTE, true);

        when(registry.contains(any(File.class))).thenReturn(false);

        invokeCleanupDirectoryStreaming(systemTempDir, false, HOUR);
        invokeCleanupDirectoryStreaming(customTempDir, false, HOUR);
        invokeCleanupDirectoryStreaming(libreOfficeTempDir, false, HOUR);

        assertFalse(Files.exists(oldTempFile), "Old temp file should be deleted");
        assertFalse(Files.exists(nestedOld), "Old nested temp file should be deleted");
        assertFalse(Files.exists(emptyFile), "Old empty temp file should be deleted");

        for (Path kept :
                new Path[] {
                    ourTempFile1,
                    ourTempFile2,
                    ourTempFile3,
                    ourTempFile4,
                    ourTempFile5,
                    sysTempFile1,
                    sysTempFile2,
                    sysTempFile3,
                    jettyFile1,
                    jettyFile2,
                    regularFile
                }) {
            assertTrue(Files.exists(kept), kept.getFileName() + " should be preserved");
        }
    }

    @Test
    public void testContainerModeCleanup() throws IOException {
        Path ourTempFile = file(systemTempDir, "output_123.pdf", MINUTE, false);
        Path sysTempFile = file(systemTempDir, "lu123abc.tmp", MINUTE, false);
        Path regularFile = file(systemTempDir, "important.txt", MINUTE, false);
        when(registry.contains(any(File.class))).thenReturn(false);

        // Container startup cleanup passes 0, which deletes matching files of any age
        invokeCleanupDirectoryStreaming(systemTempDir, true, 0);

        assertFalse(Files.exists(ourTempFile), "Our temp file should be deleted in container mode");
        assertFalse(Files.exists(sysTempFile), "System temp file should be deleted");
        assertTrue(Files.exists(regularFile), "Regular file should be preserved");
    }

    @Test
    public void testEmptyFileHandling() throws IOException {
        Path emptyFile = file(systemTempDir, "empty.tmp", 6 * MINUTE, true);
        Path recentEmptyFile = file(systemTempDir, "recent_empty.tmp", 2 * MINUTE, true);
        Path recentEmptyOurs = file(systemTempDir, "output_writing.pdf", 0, true);
        Path emptyNotOurs = file(systemTempDir, "notes.txt", 2 * HOUR, true);
        when(registry.contains(any(File.class))).thenReturn(false);

        invokeCleanupDirectoryStreaming(systemTempDir, false, HOUR);

        assertFalse(Files.exists(emptyFile), "Empty file older than 5 minutes should be deleted");
        assertTrue(Files.exists(recentEmptyFile), "Recent empty file should be kept");
        assertTrue(Files.exists(recentEmptyOurs), "A temp file still being written is kept");
        assertTrue(Files.exists(emptyNotOurs), "Empty files that are not temp files are kept");
    }

    @Test
    public void testRecursiveDirectoryCleaning() throws IOException {
        Path dir1 = Files.createDirectories(systemTempDir.resolve("dir1"));
        Path dir2 = Files.createDirectories(dir1.resolve("dir2"));
        Path dir3 = Files.createDirectories(dir2.resolve("dir3"));
        Path tempFile1 = file(dir1, "output_1.pdf", MINUTE, false);
        Path tempFile2 = file(dir2, "output_2.pdf", MINUTE, false);
        Path tempFile3 = file(dir3, "output_old_3.pdf", 2 * HOUR, false);
        when(registry.contains(any(File.class))).thenReturn(false);

        invokeCleanupDirectoryStreaming(systemTempDir, false, HOUR);

        assertTrue(Files.exists(tempFile1), "Recent temp file should be preserved");
        assertTrue(Files.exists(tempFile2), "Recent temp file should be preserved");
        assertFalse(Files.exists(tempFile3), "Old temp file in nested directory should be deleted");
    }

    @Test
    public void testRecursionStopsBelowFiveNestedFolders() throws IOException {
        Path dir = systemTempDir;
        for (int i = 1; i <= 5; i++) {
            dir = Files.createDirectories(dir.resolve("d" + i));
        }
        Path atLimit = file(dir, "output_at_limit.pdf", 2 * HOUR, false);
        Path tooDeep =
                file(
                        Files.createDirectories(dir.resolve("d6")),
                        "output_deep.pdf",
                        2 * HOUR,
                        false);
        when(registry.contains(any(File.class))).thenReturn(false);

        invokeCleanupDirectoryStreaming(systemTempDir, false, HOUR);

        assertFalse(Files.exists(atLimit), "A file five folders down is still swept");
        assertTrue(Files.exists(tooDeep), "A file six folders down is past the depth limit");
    }

    private static final long MINUTE = 60_000L;
    private static final long HOUR = 60 * MINUTE;

    private static Path file(Path dir, String name, long ageMillis, boolean empty)
            throws IOException {
        Path path = dir.resolve(name);
        Files.write(path, empty ? new byte[0] : new byte[] {1});
        Files.setLastModifiedTime(
                path, FileTime.fromMillis(System.currentTimeMillis() - ageMillis));
        return path;
    }

    /** Helper method to invoke the private cleanupDirectoryStreaming method using reflection */
    private void invokeCleanupDirectoryStreaming(
            Path directory, boolean containerMode, long maxAgeMillis) {
        try {
            // Create a consumer that tracks deleted files
            AtomicInteger deleteCount = new AtomicInteger(0);
            Consumer<Path> deleteCallback = path -> deleteCount.incrementAndGet();

            // Get the method with updated signature
            var method =
                    TempFileCleanupService.class.getDeclaredMethod(
                            "cleanupDirectoryStreaming",
                            Path.class,
                            boolean.class,
                            int.class,
                            long.class,
                            boolean.class,
                            Consumer.class);
            method.setAccessible(true);

            // Invoke the method with appropriate parameters
            method.invoke(
                    cleanupService,
                    directory,
                    containerMode,
                    0,
                    maxAgeMillis,
                    false,
                    deleteCallback);
        } catch (Exception e) {
            throw new RuntimeException("Error invoking cleanupDirectoryStreaming", e);
        }
    }
}
