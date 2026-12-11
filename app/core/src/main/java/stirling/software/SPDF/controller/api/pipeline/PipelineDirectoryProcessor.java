package stirling.software.SPDF.controller.api.pipeline;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileSystemException;
import java.nio.file.FileVisitOption;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.Resource;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.PipelineConfig;
import stirling.software.SPDF.model.PipelineOperation;
import stirling.software.SPDF.model.PipelineResult;
import stirling.software.SPDF.service.ApiDocService;
import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.service.PostHogService;
import stirling.software.common.service.ToolMetadataService;
import stirling.software.common.util.FileReadinessChecker;

import tools.jackson.databind.ObjectMapper;

/** Absent from the desktop bundle: that backend is unmetered, so a run there is off the books. */
@Service
@ConditionalOnProperty(
        name = "STIRLING_PDF_TAURI_MODE",
        havingValue = "false",
        matchIfMissing = true)
@Slf4j
public class PipelineDirectoryProcessor {

    private static final int MAX_DIRECTORY_DEPTH = 50; // Prevent excessive recursion
    private static final Pattern WATCHED_FOLDERS_PATTERN = Pattern.compile("\\\\?watchedFolders");

    private final ObjectMapper objectMapper;
    private final ApiDocService apiDocService;
    private final ToolMetadataService toolMetadataService;
    private final PipelineProcessor processor;
    private final PostHogService postHogService;
    private final FileReadinessChecker fileReadinessChecker;
    private final List<String> watchedFoldersDirs;
    private final String finishedFoldersDir;

    // Track processed directories in current scan to prevent duplicates
    private final ThreadLocal<java.util.Set<Path>> processedDirsInScan =
            ThreadLocal.withInitial(java.util.HashSet::new);

    public PipelineDirectoryProcessor(
            ObjectMapper objectMapper,
            ApiDocService apiDocService,
            ToolMetadataService toolMetadataService,
            PipelineProcessor processor,
            PostHogService postHogService,
            FileReadinessChecker fileReadinessChecker,
            RuntimePathConfig runtimePathConfig) {
        this.objectMapper = objectMapper;
        this.apiDocService = apiDocService;
        this.toolMetadataService = toolMetadataService;
        this.processor = processor;
        this.postHogService = postHogService;
        this.fileReadinessChecker = fileReadinessChecker;
        this.watchedFoldersDirs = runtimePathConfig.getPipelineWatchedFoldersPaths();
        this.finishedFoldersDir = runtimePathConfig.getPipelineFinishedFoldersPath();
    }

    @Scheduled(fixedRate = 60000)
    public void scanFolders() {
        // Clear the processed directories set for this scan cycle
        processedDirsInScan.get().clear();

        try {
            for (String watchedFoldersDir : watchedFoldersDirs) {
                scanWatchedFolder(Path.of(watchedFoldersDir).toAbsolutePath());
            }
        } finally {
            // Clean up ThreadLocal to prevent memory leaks
            processedDirsInScan.remove();
        }
    }

    private void scanWatchedFolder(Path watchedFolderPath) {
        if (!Files.exists(watchedFolderPath)) {
            try {
                Files.createDirectories(watchedFolderPath);
                log.info("Created directory: {}", watchedFolderPath);
            } catch (IOException e) {
                log.error("Error creating directory: {}", watchedFolderPath, e);
                return;
            }
        }

        // Validate the path is a directory and readable
        if (!Files.isDirectory(watchedFolderPath)) {
            log.error("Path is not a directory: {}", watchedFolderPath);
            return;
        }
        if (!Files.isReadable(watchedFolderPath)) {
            log.error("Directory is not readable: {}", watchedFolderPath);
            return;
        }

        try {
            // Use FOLLOW_LINKS to follow symlinks, with max depth to prevent infinite loops
            Files.walkFileTree(
                    watchedFolderPath,
                    EnumSet.of(FileVisitOption.FOLLOW_LINKS),
                    MAX_DIRECTORY_DEPTH,
                    new SimpleFileVisitor<>() {
                        @Override
                        public FileVisitResult preVisitDirectory(
                                Path dir, BasicFileAttributes attrs) {
                            try {
                                String dirName =
                                        dir.getFileName() != null
                                                ? dir.getFileName().toString()
                                                : "";
                                // Skip root directory and "processing" subdirectories
                                if (!dir.equals(watchedFolderPath)
                                        && !"processing".equals(dirName)) {
                                    handleDirectory(dir);
                                }
                            } catch (Exception e) {
                                log.error("Error handling directory: {}", dir, e);
                            }
                            return FileVisitResult.CONTINUE;
                        }

                        @Override
                        public FileVisitResult visitFileFailed(Path path, IOException exc) {
                            // Handle broken symlinks, permission issues, or inaccessible
                            // directories
                            if (exc != null) {
                                log.debug("Cannot access path '{}': {}", path, exc.getMessage());
                            }
                            return FileVisitResult.CONTINUE;
                        }
                    });
        } catch (IOException e) {
            log.error("Error walking through directory: {}", watchedFolderPath, e);
        }
    }

    public void handleDirectory(Path dir) throws IOException {
        // Normalize path to absolute to prevent duplicate processing from different path
        // representations
        Path normalizedDir = dir.toAbsolutePath().normalize();

        // Check if we've already processed this directory in this scan cycle
        java.util.Set<Path> processedDirs = processedDirsInScan.get();
        if (!processedDirs.add(normalizedDir)) {
            log.debug("Directory already processed in this scan cycle: {}", normalizedDir);
            return;
        }

        log.info("Handling directory: {}", dir);
        Path processingDir = createProcessingDirectory(dir);
        Optional<Path> jsonFileOptional = findJsonFile(dir);
        if (jsonFileOptional.isEmpty()) {
            log.warn("No .JSON settings file found. No processing will happen for dir {}.", dir);
            return;
        }
        Path jsonFile = jsonFileOptional.get();
        PipelineConfig config = readAndParseJson(jsonFile);
        processPipelineOperations(dir, processingDir, jsonFile, config);
    }

    private Path createProcessingDirectory(Path dir) throws IOException {
        Path processingDir = dir.resolve("processing");
        if (!Files.exists(processingDir)) {
            Files.createDirectory(processingDir);
            log.info("Created processing directory: {}", processingDir);
        }
        return processingDir;
    }

    private Optional<Path> findJsonFile(Path dir) throws IOException {
        try (Stream<Path> paths = Files.list(dir)) {
            return paths.filter(file -> file.toString().endsWith(".json")).findFirst();
        }
    }

    private PipelineConfig readAndParseJson(Path jsonFile) throws IOException {
        String jsonString = new String(Files.readAllBytes(jsonFile), StandardCharsets.UTF_8);
        log.debug("Reading JSON file: {}", jsonFile);
        return objectMapper.readValue(jsonString, PipelineConfig.class);
    }

    private void processPipelineOperations(
            Path dir, Path processingDir, Path jsonFile, PipelineConfig config) throws IOException {
        for (PipelineOperation operation : config.getOperations()) {
            validateOperation(operation);
            File[] files = collectFilesForProcessing(dir, jsonFile, operation);
            if (files.length == 0) {
                log.debug("No files detected for {} ", dir);
                return;
            }

            List<String> operationNames =
                    config.getOperations().stream().map(PipelineOperation::getOperation).toList();
            Map<String, Object> properties = new HashMap<>();
            properties.put("operations", operationNames);
            properties.put("fileCount", files.length);
            postHogService.captureEvent("pipeline_directory_event", properties);

            List<File> filesToProcess = prepareFilesForProcessing(files, processingDir);
            try (PipelineResult result =
                    runPipelineAgainstFiles(filesToProcess, config, dir, processingDir)) {}
        }
    }

    private void validateOperation(PipelineOperation operation) throws IOException {
        if (!apiDocService.isValidOperation(operation.getOperation(), operation.getParameters())) {
            throw new IOException("Invalid operation: " + operation.getOperation());
        }
    }

    private File[] collectFilesForProcessing(Path dir, Path jsonFile, PipelineOperation operation)
            throws IOException {

        List<String> inputExtensions =
                toolMetadataService.getExtensionTypes(false, operation.getOperation());
        log.info(
                "Allowed extensions for operation {}: {}",
                operation.getOperation(),
                inputExtensions);

        boolean allowAllFiles = inputExtensions.contains("ALL");

        try (Stream<Path> paths = Files.list(dir)) {
            File[] files =
                    paths.filter(
                                    path -> {
                                        if (Files.isDirectory(path)) {
                                            return false;
                                        }
                                        if (path.equals(jsonFile)) {
                                            return false;
                                        }

                                        // Get file extension
                                        String filename = path.getFileName().toString();
                                        String extension =
                                                filename.contains(".")
                                                        ? filename.substring(
                                                                        filename.lastIndexOf('.')
                                                                                + 1)
                                                                .toLowerCase(Locale.ROOT)
                                                        : "";

                                        // Check against allowed extensions
                                        boolean isAllowed =
                                                allowAllFiles
                                                        || inputExtensions.contains(
                                                                extension.toLowerCase());
                                        if (!isAllowed) {
                                            log.info(
                                                    "Skipping file with unsupported extension: {}"
                                                            + " ({})",
                                                    filename,
                                                    extension);
                                        }
                                        return isAllowed;
                                    })
                            .filter(
                                    path -> {
                                        if (!fileReadinessChecker.isReady(path)) {
                                            log.info(
                                                    "File '{}' is not yet ready for processing"
                                                            + " (still being written or locked),"
                                                            + " will retry on next scan cycle",
                                                    path.getFileName());
                                            return false;
                                        }
                                        return true;
                                    })
                            .map(Path::toAbsolutePath)
                            .filter(path -> true)
                            .map(Path::toFile)
                            .toArray(File[]::new);
            log.info(
                    "Collected {} files for processing for {}",
                    files.length,
                    dir.toAbsolutePath().toString());
            return files;
        }
    }

    private List<File> prepareFilesForProcessing(File[] files, Path processingDir)
            throws IOException {
        List<File> filesToProcess = new ArrayList<>();
        for (File file : files) {
            Path targetPath = resolveUniqueFilePath(processingDir, file.getName());

            // Retry with exponential backoff
            int maxRetries = 3;
            int retryDelayMs = 500;
            boolean moved = false;

            for (int attempt = 1; attempt <= maxRetries; attempt++) {
                try {
                    Files.move(file.toPath(), targetPath, StandardCopyOption.REPLACE_EXISTING);
                    moved = true;
                    break;
                } catch (FileSystemException e) {
                    if (attempt < maxRetries) {
                        log.info("File move failed (attempt {}), retrying...", attempt);
                        try {
                            Thread.sleep(retryDelayMs * (int) Math.pow(2, attempt - 1));
                        } catch (InterruptedException e1) {
                            log.error("prepareFilesForProcessing failure", e);
                        }
                    }
                }
            }

            if (moved) {
                filesToProcess.add(targetPath.toFile());
            } else {
                log.error("Failed to move file after {} attempts: {}", maxRetries, file.getName());
            }
        }
        return filesToProcess;
    }

    private Path resolveUniqueFilePath(Path directory, String originalFileName) {
        Path filePath = directory.resolve(originalFileName);
        int counter = 1;
        while (Files.exists(filePath)) {
            String newName = appendSuffixToFileName(originalFileName, " (" + counter + ")");
            filePath = directory.resolve(newName);
            counter++;
        }
        return filePath;
    }

    private String appendSuffixToFileName(String originalFileName, String suffix) {
        int dotIndex = originalFileName.lastIndexOf('.');
        if (dotIndex == -1) {
            return originalFileName + suffix;
        } else {
            return originalFileName.substring(0, dotIndex)
                    + suffix
                    + originalFileName.substring(dotIndex);
        }
    }

    PipelineResult runPipelineAgainstFiles(
            List<File> filesToProcess, PipelineConfig config, Path dir, Path processingDir)
            throws IOException {
        PipelineResult result = null;
        try {
            List<Resource> inputFiles =
                    processor.generateInputFiles(filesToProcess.toArray(new File[0]));
            if (inputFiles == null || inputFiles.isEmpty()) {
                return new PipelineResult();
            }
            result = processor.runPipelineAgainstFiles(inputFiles, config);

            if (result.isHasErrors()) {
                log.error("Errors occurred during processing, retaining original files");
                moveToErrorDirectory(filesToProcess, dir);
            } else {
                moveAndRenameFiles(result.getOutputFiles(), config, dir);
                deleteOriginalFiles(filesToProcess, processingDir);
            }
            return result;
        } catch (Exception e) {
            log.error("Error during processing", e);
            if (result != null) {
                result.close();
            }
            // processing/ is never scanned, so leaving them there would lose them silently.
            moveToErrorDirectory(filesToProcess, dir);
            return new PipelineResult();
        }
    }

    private void moveToErrorDirectory(List<File> files, Path originalDir) throws IOException {
        Path errorDir = originalDir.resolve("error");
        if (!Files.exists(errorDir)) {
            Files.createDirectories(errorDir);
        }

        for (File file : files) {
            if (!file.exists()) {
                continue;
            }
            Path target = resolveUniqueFilePath(errorDir, file.getName());
            Files.move(file.toPath(), target);
            log.info("Moved failed file to error directory for investigation: {}", target);
        }
    }

    private void moveAndRenameFiles(List<Resource> resources, PipelineConfig config, Path dir)
            throws IOException {
        Set<Path> written = new HashSet<>();
        for (Resource resource : resources) {
            String outputFileName = createOutputFileName(resource, config);
            Path outputPath = determineOutputPath(config, dir);
            if (!Files.exists(outputPath)) {
                Files.createDirectories(outputPath);
                log.info("Created directory: {}", outputPath);
            }
            Path outputFile = unwrittenThisRun(outputPath, outputFileName, written);
            try (OutputStream os = new FileOutputStream(outputFile.toFile());
                    InputStream is = resource.getInputStream()) {
                is.transferTo(os);
            }
            log.info("File moved and renamed to {}", outputFile);
        }
    }

    /**
     * A second output of one run with the same name gets "name (n).ext" rather than overwriting the
     * first, since the inputs are deleted afterwards. Files left by earlier runs are still
     * replaced.
     */
    private Path unwrittenThisRun(Path directory, String fileName, Set<Path> written) {
        Path candidate = directory.resolve(fileName);
        for (int n = 1; !written.add(candidate); n++) {
            candidate = directory.resolve(appendSuffixToFileName(fileName, " (" + n + ")"));
        }
        return candidate;
    }

    private String createOutputFileName(Resource resource, PipelineConfig config) {
        String resourceName = resource.getFilename();
        String baseName = resourceName.substring(0, resourceName.lastIndexOf('.'));
        String extension = resourceName.substring(resourceName.lastIndexOf('.') + 1);
        String outputFileName =
                config.getOutputPattern()
                                .replace("{filename}", baseName)
                                .replace("{pipelineName}", config.getName())
                                .replace(
                                        "{date}",
                                        LocalDate.now()
                                                .format(DateTimeFormatter.ofPattern("yyyyMMdd")))
                                .replace(
                                        "{time}",
                                        LocalTime.now()
                                                .format(DateTimeFormatter.ofPattern("HHmmss")))
                        + "."
                        + extension;
        return outputFileName;
    }

    // Drops the root ("/" or a drive) so the folder can be appended to another path on Windows.
    private static String withoutRoot(Path dir) {
        Path root = dir.getRoot();
        return root == null ? dir.toString() : root.relativize(dir).toString();
    }

    Path determineOutputPath(PipelineConfig config, Path dir) {
        Path outputRoot = Path.of(finishedFoldersDir).toAbsolutePath().normalize();
        String configured = config.getOutputDir();
        if (configured == null || configured.isBlank()) {
            return outputRoot;
        }
        String outputDir =
                WATCHED_FOLDERS_PATTERN
                        .matcher(
                                configured
                                        .replace("{outputFolder}", finishedFoldersDir)
                                        .replace("{folderName}", withoutRoot(dir)))
                        .replaceAll("");
        Path resolved;
        try {
            resolved = Path.of(outputDir).toAbsolutePath().normalize();
        } catch (InvalidPathException e) {
            log.warn("Ignoring invalid outputDir '{}' in {}", configured, dir);
            return outputRoot;
        }
        if (!resolved.startsWith(outputRoot)) {
            log.warn(
                    "Ignoring outputDir '{}' in {}: it resolves outside {}",
                    configured,
                    dir,
                    outputRoot);
            return outputRoot;
        }
        return resolved;
    }

    private void deleteOriginalFiles(List<File> filesToProcess, Path processingDir)
            throws IOException {
        for (File file : filesToProcess) {
            Files.deleteIfExists(processingDir.resolve(file.getName()));
            log.info("Deleted original file: {}", file.getName());
        }
    }
}
