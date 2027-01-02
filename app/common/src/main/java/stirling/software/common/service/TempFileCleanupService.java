package stirling.software.common.service;

import java.io.IOException;
import java.nio.file.FileVisitOption;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Duration;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.function.Predicate;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.scheduling.LazyScheduledTask;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;

/**
 * Service to periodically clean up temporary files. Runs scheduled tasks to delete old temp files
 * and directories.
 */
@Slf4j
@Service
public class TempFileCleanupService {

    private final TempFileRegistry registry;
    private final TempFileManager tempFileManager;
    private final ApplicationProperties applicationProperties;
    private final LazyScheduledTask cleanupSweep;

    @Autowired
    @Qualifier("machineType")
    private String machineType;

    public TempFileCleanupService(
            TempFileRegistry registry,
            TempFileManager tempFileManager,
            ApplicationProperties applicationProperties,
            TaskScheduler scheduler) {
        this.registry = registry;
        this.tempFileManager = tempFileManager;
        this.applicationProperties = applicationProperties;
        this.cleanupSweep = new LazyScheduledTask(scheduler, this::scheduledCleanup);
    }

    // Maximum recursion depth for directory traversal
    private static final int MAX_RECURSION_DEPTH = 5;

    // JPDFium sweeps its own extraction dirs on native load
    private static final String JPDFIUM_DIR_PREFIX = "jpdfium-";

    // File patterns that identify our temp files
    private static final Predicate<String> IS_OUR_TEMP_FILE =
            fileName ->
                    fileName.startsWith("stirling-pdf-")
                            || fileName.startsWith("output_")
                            || fileName.startsWith("compressedPDF")
                            || fileName.startsWith("pdf-save-")
                            || fileName.startsWith("pdf-stream-")
                            || fileName.startsWith("PDFBox")
                            || fileName.startsWith("input_")
                            || fileName.startsWith("overlay-");

    // File patterns that identify common system temp files
    private static final Predicate<String> IS_SYSTEM_TEMP_FILE =
            fileName ->
                    RegexPatternUtils.getInstance()
                                    .getSystemTempFile1Pattern()
                                    .matcher(fileName)
                                    .matches()
                            || RegexPatternUtils.getInstance()
                                    .getSystemTempFile2Pattern()
                                    .matcher(fileName)
                                    .matches()
                            || (fileName.startsWith("tmp") && !fileName.contains("jetty"))
                            || fileName.startsWith("OSL_PIPE_")
                            || (fileName.endsWith(".tmp") && !fileName.contains("jetty"));

    // File patterns that should be excluded from cleanup
    private static final Predicate<String> SHOULD_SKIP =
            fileName ->
                    fileName.contains("jetty")
                            || fileName.startsWith("jetty-")
                            || "proc".equals(fileName)
                            || "sys".equals(fileName)
                            || "dev".equals(fileName)
                            || "hsperfdata_stirlingpdfuser".equals(fileName)
                            || fileName.startsWith("hsperfdata_")
                            || ".pdfbox.cache".equals(fileName);

    @PostConstruct
    public void init() {
        // Create necessary directories
        ensureDirectoriesExist();

        // Perform startup cleanup if enabled
        if (applicationProperties.getSystem().getTempFileManagement().isStartupCleanup()) {
            runStartupCleanup();
        }
        // Startup removed today's stale files, but external producers can create
        // more without touching the registry; keep the periodic sweep armed.
        ensureScheduled(
                Duration.ofMinutes(
                        applicationProperties
                                .getSystem()
                                .getTempFileManagement()
                                .getCleanupIntervalMinutes()));
    }

    /** Ensure that all required temp directories exist */
    private void ensureDirectoriesExist() {
        try {
            ApplicationProperties.TempFileManagement tempFiles =
                    applicationProperties.getSystem().getTempFileManagement();

            // Create the main temp directory
            String customTempDirectory = tempFiles.getBaseTmpDir();
            if (customTempDirectory != null && !customTempDirectory.isEmpty()) {
                Path tempDir = Path.of(customTempDirectory);
                if (!Files.exists(tempDir)) {
                    Files.createDirectories(tempDir);
                    log.info("Created temp directory: {}", tempDir);
                }
            }

        } catch (IOException e) {
            log.error("Error creating temp directories", e);
        }
    }

    /** Registers the periodic sweep on the first temp-file use. */
    public boolean ensureScheduled() {
        return ensureScheduled(Duration.ZERO);
    }

    private boolean ensureScheduled(Duration initialDelay) {
        long minutes =
                applicationProperties
                        .getSystem()
                        .getTempFileManagement()
                        .getCleanupIntervalMinutes();
        Duration interval = Duration.ofMinutes(minutes);
        return cleanupSweep.ensureFixedRate(initialDelay, interval);
    }

    /** Periodic sweep, armed by {@link #ensureScheduled()}. */
    public void scheduledCleanup() {
        log.debug("Running scheduled temporary file cleanup");
        long maxAgeMillis = tempFileManager.getMaxAgeMillis();

        // Clean up registered temp files (managed by TempFileRegistry)
        int registeredDeletedCount = tempFileManager.cleanupOldTempFiles(maxAgeMillis);

        // Clean up registered temp directories
        int directoriesDeletedCount = 0;
        for (Path directory : registry.getTempDirectories()) {
            try {
                if (Files.exists(directory)
                        && shouldDeleteRegisteredDirectory(directory, maxAgeMillis)) {
                    GeneralUtils.deleteDirectory(directory);
                    registry.unregisterDirectory(directory);
                    directoriesDeletedCount++;
                    log.debug("Cleaned up temporary directory: {}", directory);
                }
            } catch (IOException e) {
                log.warn("Failed to clean up temporary directory: {}", directory, e);
            }
        }

        // Clean up PDFBox cache file
        cleanupPDFBoxCache();

        // Clean up unregistered temp files based on our cleanup strategy
        boolean containerMode = isContainerMode();
        int unregisteredDeletedCount = cleanupUnregisteredFiles(containerMode, true, maxAgeMillis);

        if (registeredDeletedCount > 0
                || unregisteredDeletedCount > 0
                || directoriesDeletedCount > 0) {
            log.info(
                    "Scheduled cleanup complete. Deleted {} registered files, {} unregistered files, {} directories",
                    registeredDeletedCount,
                    unregisteredDeletedCount,
                    directoriesDeletedCount);
        }
    }

    /**
     * Perform startup cleanup of stale temporary files from previous runs. This is especially
     * important in Docker environments where temp files persist between container restarts.
     */
    private void runStartupCleanup() {
        boolean containerMode = isContainerMode();

        log.info("Running in {} mode", machineType);

        // For startup cleanup, we use a longer timeout for non-container environments
        long maxAgeMillis = containerMode ? 0 : 24 * 60 * 60 * 1000; // 0 or 24 hours

        int totalDeletedCount = cleanupUnregisteredFiles(containerMode, false, maxAgeMillis);
        if (totalDeletedCount > 0) {
            log.info(
                    "Startup cleanup complete. Deleted {} temporary files/directories",
                    totalDeletedCount);
        }
    }

    /**
     * Clean up unregistered temporary files across all configured temp directories.
     *
     * @param containerMode Whether we're in container mode (more aggressive cleanup)
     * @param isScheduled Whether this is a scheduled cleanup or startup cleanup
     * @param maxAgeMillis Maximum age of files to clean in milliseconds
     * @return Number of files deleted
     */
    private int cleanupUnregisteredFiles(
            boolean containerMode, boolean isScheduled, long maxAgeMillis) {
        AtomicInteger totalDeletedCount = new AtomicInteger(0);

        try {
            ApplicationProperties.TempFileManagement tempFiles =
                    applicationProperties.getSystem().getTempFileManagement();
            Path[] dirsToScan;
            if (tempFiles.isCleanupSystemTemp()
                    && tempFiles.getSystemTempDir() != null
                    && !tempFiles.getSystemTempDir().isEmpty()) {
                Path systemTempPath = getSystemTempPath();
                dirsToScan = new Path[] {systemTempPath, Path.of(tempFiles.getBaseTmpDir())};
            } else {
                dirsToScan = new Path[] {Path.of(tempFiles.getBaseTmpDir())};
            }

            // Process each directory
            Arrays.stream(dirsToScan)
                    .filter(Files::exists)
                    .forEach(
                            tempDir -> {
                                try {
                                    String phase = isScheduled ? "scheduled" : "startup";
                                    log.debug(
                                            "Scanning directory for {} cleanup: {}",
                                            phase,
                                            tempDir);

                                    AtomicInteger dirDeletedCount = new AtomicInteger(0);
                                    cleanupDirectoryStreaming(
                                            tempDir,
                                            containerMode,
                                            0,
                                            maxAgeMillis,
                                            isScheduled,
                                            path -> {
                                                dirDeletedCount.incrementAndGet();
                                                if (log.isDebugEnabled()) {
                                                    log.debug(
                                                            "Deleted temp file during {} cleanup: {}",
                                                            phase,
                                                            path);
                                                }
                                            });

                                    int count = dirDeletedCount.get();
                                    totalDeletedCount.addAndGet(count);
                                    if (count > 0) {
                                        log.debug(
                                                "Cleaned up {} files/directories in {}",
                                                count,
                                                tempDir);
                                    }
                                } catch (IOException e) {
                                    log.error("Error during cleanup of directory: {}", tempDir, e);
                                }
                            });
        } catch (Exception e) {
            log.error("Error during cleanup of unregistered files", e);
        }

        return totalDeletedCount.get();
    }

    private boolean shouldDeleteRegisteredDirectory(Path directory, long maxAgeMillis) {
        if (maxAgeMillis <= 0) {
            return true;
        }

        try {
            long currentTime = System.currentTimeMillis();
            long lastModified = Files.getLastModifiedTime(directory).toMillis();
            return (currentTime - lastModified) > maxAgeMillis;
        } catch (IOException e) {
            log.debug("Could not check directory age, skipping cleanup: {}", directory, e);
            return false;
        }
    }

    /** Get the system temp directory path based on configuration or system property. */
    private Path getSystemTempPath() {
        String systemTempDir =
                applicationProperties.getSystem().getTempFileManagement().getSystemTempDir();
        if (systemTempDir != null && !systemTempDir.isEmpty()) {
            return Path.of(systemTempDir);
        } else {
            return Path.of(System.getProperty("java.io.tmpdir"));
        }
    }

    /** Determine if we're running in a container environment. */
    private boolean isContainerMode() {
        return "Docker".equals(machineType) || "Kubernetes".equals(machineType);
    }

    /**
     * Recursively clean up a directory using a streaming approach to reduce memory usage.
     *
     * @param directory The directory to clean
     * @param containerMode Whether we're in container mode (more aggressive cleanup)
     * @param depth Current recursion depth
     * @param maxAgeMillis Maximum age of files to delete
     * @param isScheduled Whether this is a scheduled cleanup (vs startup)
     * @param onDeleteCallback Callback function when a file is deleted
     * @throws IOException If an I/O error occurs
     */
    private void cleanupDirectoryStreaming(
            Path directory,
            boolean containerMode,
            int depth,
            long maxAgeMillis,
            boolean isScheduled,
            Consumer<Path> onDeleteCallback)
            throws IOException {

        if (depth > MAX_RECURSION_DEPTH) {
            log.debug("Maximum directory recursion depth reached for: {}", directory);
            return;
        }

        long now = System.currentTimeMillis();
        // walkFileTree hands over attributes from the listing, so each entry costs at most one stat
        Files.walkFileTree(
                directory,
                EnumSet.noneOf(FileVisitOption.class),
                MAX_RECURSION_DEPTH - depth + 1,
                new SimpleFileVisitor<>() {
                    @Override
                    public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                        if (dir.equals(directory)) {
                            return FileVisitResult.CONTINUE;
                        }
                        String name = dir.getFileName().toString();
                        // JPDFium's lock-aware sweep owns its dirs; unlinking a live .lock hides it
                        return SHOULD_SKIP.test(name) || name.startsWith(JPDFIUM_DIR_PREFIX)
                                ? FileVisitResult.SKIP_SUBTREE
                                : FileVisitResult.CONTINUE;
                    }

                    @Override
                    public FileVisitResult visitFile(Path path, BasicFileAttributes attrs) {
                        if (!attrs.isRegularFile() && !attrs.isOther()) {
                            return FileVisitResult.CONTINUE;
                        }
                        String fileName = path.getFileName().toString();
                        if (SHOULD_SKIP.test(fileName)
                                || !shouldDeleteFile(
                                        fileName, attrs, containerMode, maxAgeMillis, now)
                                || registry.contains(path.toFile())) {
                            return FileVisitResult.CONTINUE;
                        }
                        try {
                            // Listing data can lag a file still being written; confirm live values
                            BasicFileAttributes live =
                                    Files.readAttributes(path, BasicFileAttributes.class);
                            if (!shouldDeleteFile(
                                    fileName,
                                    live,
                                    containerMode,
                                    maxAgeMillis,
                                    System.currentTimeMillis())) {
                                return FileVisitResult.CONTINUE;
                            }
                            Files.deleteIfExists(path);
                            onDeleteCallback.accept(path);
                        } catch (NoSuchFileException e) {
                            log.debug("Temp file already gone: {}", path);
                        } catch (IOException e) {
                            if (e.getMessage() != null
                                    && e.getMessage().contains("being used by another process")) {
                                log.debug("File locked, skipping delete: {}", path);
                            } else {
                                log.warn("Failed to delete temp file: {}", path, e);
                            }
                        }
                        return FileVisitResult.CONTINUE;
                    }

                    @Override
                    public FileVisitResult visitFileFailed(Path path, IOException e) {
                        log.debug("Could not read temp path, skipping: {}", path, e);
                        return FileVisitResult.CONTINUE;
                    }

                    @Override
                    public FileVisitResult postVisitDirectory(Path dir, IOException e) {
                        if (e != null) {
                            log.warn("Error processing subdirectory: {}", dir, e);
                        }
                        return FileVisitResult.CONTINUE;
                    }
                });
    }

    /** Decides from the name first, so files that are not ours never need their size or age. */
    private boolean shouldDeleteFile(
            String fileName,
            BasicFileAttributes attrs,
            boolean containerMode,
            long maxAgeMillis,
            long now) {
        boolean isOurTempFile = IS_OUR_TEMP_FILE.test(fileName);
        boolean isSystemTempFile = !isOurTempFile && IS_SYSTEM_TEMP_FILE.test(fileName);
        if (!isOurTempFile && !isSystemTempFile) {
            return false;
        }

        long age = now - attrs.lastModifiedTime().toMillis();
        // Zero-byte temp files are usually abandoned writes; drop them after five minutes
        if (attrs.size() == 0 && age > 5 * 60 * 1000) {
            return true;
        }
        if (!isOurTempFile && !containerMode) {
            return false;
        }
        return maxAgeMillis <= 0 || age > maxAgeMillis;
    }

    /**
     * Clean up PDFBox cache file from user home directory. This cache file can grow large and
     * should be periodically cleaned.
     */
    private void cleanupPDFBoxCache() {
        try {
            Path userHome = Path.of(System.getProperty("user.home"));
            Path pdfboxCache = userHome.resolve(".pdfbox.cache");

            if (Files.exists(pdfboxCache)) {
                Files.deleteIfExists(pdfboxCache);
                log.debug("Cleaned up PDFBox cache file: {}", pdfboxCache);
            }
        } catch (IOException e) {
            log.warn("Failed to clean up PDFBox cache file", e);
        }
    }
}
