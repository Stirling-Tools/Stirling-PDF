package stirling.software.common.service;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;

import io.github.pixee.security.ZipSecurity;

import jakarta.annotation.PreDestroy;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.JobStore;
import stirling.software.common.cluster.JobStoreEntry;
import stirling.software.common.cluster.JobStoreEntry.JobState;
import stirling.software.common.cluster.JobStoreEntry.SharedResult;
import stirling.software.common.model.job.JobResult;
import stirling.software.common.model.job.JobStats;
import stirling.software.common.model.job.ResultFile;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/** Manages async tasks and their results */
@Service
@Slf4j
public class TaskManager {
    private static final ObjectMapper RESULT_MAPPER = new ObjectMapper();

    // Keeps an unusually large result out of the shared store; only its own node serves it.
    private static final int MAX_SHARED_RESULT_CHARS = 1024 * 1024;

    private static final Duration MIN_SHARED_TIME = Duration.ofSeconds(1);

    private final Map<String, JobResult> jobResults = new ConcurrentHashMap<>();

    // Jobs whose latest state other nodes have not seen, because the shared store was unreachable
    private final Set<String> unpublishedJobs = ConcurrentHashMap.newKeySet();

    @Value("${stirling.jobResultExpiryMinutes:30}")
    private int jobResultExpiryMinutes = 30;

    /** Maximum age of a task that never reached a terminal state. */
    @Value("${stirling.job.pendingExpiryMinutes:1440}")
    private int pendingJobExpiryMinutes = 1440;

    private final FileStorage fileStorage;
    private final JobStore jobStore;
    private final ClusterBackplane clusterBackplane;
    private final ScheduledExecutorService cleanupExecutor =
            Executors.newSingleThreadScheduledExecutor(
                    Thread.ofVirtual().name("task-cleanup-", 0).factory());

    @Autowired
    public TaskManager(
            FileStorage fileStorage, JobStore jobStore, ClusterBackplane clusterBackplane) {
        this.fileStorage = fileStorage;
        this.jobStore = jobStore;
        this.clusterBackplane = clusterBackplane;

        cleanupExecutor.scheduleAtFixedRate(this::cleanupOldJobs, 10, 10, TimeUnit.MINUTES);
        cleanupExecutor.scheduleWithFixedDelay(this::publishMissedUpdates, 5, 5, TimeUnit.SECONDS);

        log.debug(
                "Task manager initialized with job result expiry of {} minutes",
                jobResultExpiryMinutes);
    }

    /**
     * Create a new task with the given job ID
     *
     * @param jobId The job ID
     */
    public void createTask(String jobId) {
        JobResult result = JobResult.createNew(jobId);
        jobResults.put(jobId, result);
        writeThrough(jobId, result);
        log.debug("Created task with job ID: {}", jobId);
    }

    /**
     * Set the result of a task as a general object
     *
     * @param jobId The job ID
     * @param result The result object
     */
    public void setResult(String jobId, Object result) {
        JobResult jobResult = getOrCreateJobResult(jobId);
        jobResult.completeWithResult(result);
        writeThrough(jobId, jobResult);
        log.debug("Set result for job ID: {}", jobId);
    }

    /**
     * Set the result of a task as a file
     *
     * @param jobId The job ID
     * @param fileId The file ID
     * @param originalFileName The original file name
     * @param contentType The content type of the file
     */
    public void setFileResult(
            String jobId, String fileId, String originalFileName, String contentType) {
        JobResult jobResult = getOrCreateJobResult(jobId);

        // Check if this is a ZIP file that should be extracted
        if (isZipFile(contentType, originalFileName)) {
            try {
                List<ResultFile> extractedFiles =
                        extractZipToIndividualFiles(fileId, originalFileName);
                if (!extractedFiles.isEmpty()) {
                    jobResult.completeWithFiles(extractedFiles);
                    writeThrough(jobId, jobResult);
                    log.debug(
                            "Set multiple file results for job ID: {} with {} files extracted from"
                                    + " ZIP",
                            jobId,
                            extractedFiles.size());
                    return;
                }
            } catch (Exception e) {
                log.warn(
                        "Failed to extract ZIP file for job {}: {}. Falling back to single file"
                                + " result.",
                        jobId,
                        e.getMessage());
            }
        }

        // Handle as single file using new ResultFile approach
        try {
            long fileSize = fileStorage.getFileSize(fileId);
            jobResult.completeWithSingleFile(fileId, originalFileName, contentType, fileSize);
            log.debug("Set single file result for job ID: {} with file ID: {}", jobId, fileId);
        } catch (Exception e) {
            log.warn(
                    "Failed to get file size for job {}: {}. Using size 0.", jobId, e.getMessage());
            jobResult.completeWithSingleFile(fileId, originalFileName, contentType, 0);
        }
        writeThrough(jobId, jobResult);
    }

    /**
     * Set the result of a task as multiple files
     *
     * @param jobId The job ID
     * @param resultFiles The list of result files
     */
    public void setMultipleFileResults(String jobId, List<ResultFile> resultFiles) {
        JobResult jobResult = getOrCreateJobResult(jobId);
        jobResult.completeWithFiles(resultFiles);
        writeThrough(jobId, jobResult);
        log.debug(
                "Set multiple file results for job ID: {} with {} files",
                jobId,
                resultFiles.size());
    }

    /**
     * Set an error for a task
     *
     * @param jobId The job ID
     * @param error The error message
     */
    public void setError(String jobId, String error) {
        JobResult jobResult = getOrCreateJobResult(jobId);
        jobResult.failWithError(error);
        writeThrough(jobId, jobResult);
        log.debug("Set error for job ID: {}: {}", jobId, error);
    }

    /**
     * Mark a task as complete
     *
     * @param jobId The job ID
     */
    public void setComplete(String jobId) {
        JobResult jobResult = getOrCreateJobResult(jobId);
        if (jobResult.getResult() == null
                && !jobResult.hasFiles()
                && jobResult.getError() == null) {
            // If no result or error has been set, mark it as complete with an empty result
            jobResult.completeWithResult("Task completed successfully");
        }
        writeThrough(jobId, jobResult);
        log.debug("Marked job ID: {} as complete", jobId);
    }

    /**
     * Check if a task is complete
     *
     * @param jobId The job ID
     * @return true if the task is complete, false otherwise
     */
    public boolean isComplete(String jobId) {
        JobResult result = jobResults.get(jobId);
        return result != null && result.isComplete();
    }

    /**
     * Get the result of a task
     *
     * @param jobId The job ID
     * @return The result object, or null if the task doesn't exist or is not complete
     */
    public JobResult getJobResult(String jobId) {
        return jobResults.get(jobId);
    }

    /**
     * Add a note to a task. Notes are informational messages that can be attached to a job for
     * tracking purposes.
     *
     * @param jobId The job ID
     * @param note The note to add
     * @return true if the note was added successfully, false if the job doesn't exist
     */
    public boolean addNote(String jobId, String note) {
        JobResult jobResult = jobResults.get(jobId);
        if (jobResult != null) {
            jobResult.addNote(note);
            writeThrough(jobId, jobResult);
            log.debug("Added note to job ID: {}: {}", jobId, note);
            return true;
        }
        log.warn("Attempted to add note to non-existent job ID: {}", jobId);
        return false;
    }

    /**
     * Record a persistent input copy against a job so cleanup deletes it with the results.
     *
     * @param jobId The job ID
     * @param fileId The FileStorage id of the input copy
     * @return true if the job exists and the id was recorded
     */
    public boolean registerInputFile(String jobId, String fileId) {
        JobResult jobResult = jobResults.get(jobId);
        if (jobResult == null) {
            log.warn("Attempted to register an input file against non-existent job ID: {}", jobId);
            return false;
        }
        jobResult.addInputFileId(fileId);
        log.debug("Registered input file {} for job {}", fileId, jobId);
        return true;
    }

    /** Attach metadata to a job and write it through to the shared store for cluster peers. */
    public boolean putMetadata(String jobId, String key, String value) {
        JobResult jobResult = jobResults.get(jobId);
        if (jobResult != null) {
            jobResult.putMetadata(key, value);
            writeThrough(jobId, jobResult);
            return true;
        }
        log.warn("Attempted to set metadata on non-existent job ID: {}", jobId);
        return false;
    }

    /**
     * Get statistics about all jobs in the system
     *
     * @return Job statistics
     */
    public JobStats getJobStats() {
        int totalJobs = jobResults.size();
        int activeJobs = 0;
        int completedJobs = 0;
        int failedJobs = 0;
        int successfulJobs = 0;
        int fileResultJobs = 0;

        LocalDateTime oldestActiveJobTime = null;
        LocalDateTime newestActiveJobTime = null;
        long totalProcessingTimeMs = 0;

        for (JobResult result : jobResults.values()) {
            if (result.isComplete()) {
                completedJobs++;

                // Calculate processing time for completed jobs
                if (result.getCreatedAt() != null && result.getCompletedAt() != null) {
                    long processingTimeMs =
                            java.time.Duration.between(
                                            result.getCreatedAt(), result.getCompletedAt())
                                    .toMillis();
                    totalProcessingTimeMs += processingTimeMs;
                }

                if (result.getError() != null) {
                    failedJobs++;
                } else {
                    successfulJobs++;
                    if (result.hasFiles()) {
                        fileResultJobs++;
                    }
                }
            } else {
                activeJobs++;

                // Track oldest and newest active jobs
                if (result.getCreatedAt() != null) {
                    if (oldestActiveJobTime == null
                            || result.getCreatedAt().isBefore(oldestActiveJobTime)) {
                        oldestActiveJobTime = result.getCreatedAt();
                    }

                    if (newestActiveJobTime == null
                            || result.getCreatedAt().isAfter(newestActiveJobTime)) {
                        newestActiveJobTime = result.getCreatedAt();
                    }
                }
            }
        }

        // Calculate average processing time
        long averageProcessingTimeMs =
                completedJobs > 0 ? totalProcessingTimeMs / completedJobs : 0;

        return JobStats.builder()
                .totalJobs(totalJobs)
                .activeJobs(activeJobs)
                .completedJobs(completedJobs)
                .failedJobs(failedJobs)
                .successfulJobs(successfulJobs)
                .fileResultJobs(fileResultJobs)
                .oldestActiveJobTime(oldestActiveJobTime)
                .newestActiveJobTime(newestActiveJobTime)
                .averageProcessingTimeMs(averageProcessingTimeMs)
                .build();
    }

    /**
     * Get or create a job result
     *
     * @param jobId The job ID
     * @return The job result
     */
    private JobResult getOrCreateJobResult(String jobId) {
        return jobResults.computeIfAbsent(jobId, JobResult::createNew);
    }

    /**
     * What a cleanup pass removed. Returned by the on-demand cleanup so callers can assert on it.
     */
    public record CleanupSummary(int jobsRemoved, int filesDeleted, int jobsRetained) {}

    /**
     * Clean up old completed job results. Always runs locally: the backplane TTL expires the shared
     * job row, but only this sweep frees this node's {@code jobResults} heap and result files.
     */
    public CleanupSummary cleanupOldJobs() {
        return cleanupJobs(false, jobId -> true);
    }

    /**
     * Force-expire this node's finished jobs now, ignoring the age threshold. Jobs still running
     * are left alone - deleting their files mid-flight would break them - and are reported as
     * retained.
     *
     * <p>Unlike {@link #cleanupOldJobs()} this always runs locally: it is an explicit request to
     * release this node's storage, not the scheduled sweep the backplane TTL owns.
     *
     * @param jobIdFilter Only jobs whose id passes this predicate are considered, so a caller can
     *     restrict the sweep to jobs the requester is allowed to touch
     * @return What was removed
     */
    public CleanupSummary cleanupFinishedJobsNow(Predicate<String> jobIdFilter) {
        return cleanupJobs(true, jobIdFilter);
    }

    private CleanupSummary cleanupJobs(boolean force, Predicate<String> filter) {
        LocalDateTime expiryThreshold =
                LocalDateTime.now().minus(jobResultExpiryMinutes, ChronoUnit.MINUTES);
        LocalDateTime pendingExpiryThreshold =
                LocalDateTime.now().minus(pendingJobExpiryMinutes, ChronoUnit.MINUTES);
        int removedCount = 0;
        int filesDeleted = 0;
        int retainedCount = 0;

        try {
            for (Map.Entry<String, JobResult> entry : jobResults.entrySet()) {
                JobResult result = entry.getValue();

                if (!filter.test(entry.getKey())) {
                    retainedCount++;
                    continue;
                }

                boolean expiredCompletedJob =
                        result.isComplete()
                                && (force
                                        || (result.getCompletedAt() != null
                                                && result.getCompletedAt()
                                                        .isBefore(expiryThreshold)));
                boolean abandonedPendingJob =
                        !result.isComplete()
                                && result.getCreatedAt() != null
                                && result.getCreatedAt().isBefore(pendingExpiryThreshold);

                // Remove old terminal results and abandoned pending jobs. Without the second
                // branch, a client that starts a task and never completes it keeps its result in
                // memory forever.
                if (expiredCompletedJob || abandonedPendingJob) {
                    // Locked, so a late write cannot bring the shared row back
                    synchronized (result) {
                        // A distributed backplane TTLs the shared row, but a forced sweep is early.
                        // Row first: if that fails, no node offers files that are already gone.
                        if (jobStore != null
                                && (force
                                        || clusterBackplane == null
                                        || clusterBackplane.shouldRunLocalCleanup())) {
                            jobStore.delete(entry.getKey());
                        }

                        // Clean up file results
                        if (expiredCompletedJob) {
                            filesDeleted += cleanupJobFiles(result, entry.getKey());
                        }

                        // Remove the job result
                        jobResults.remove(entry.getKey());
                    }
                    removedCount++;
                } else {
                    retainedCount++;
                }
            }

            if (removedCount > 0) {
                log.info(
                        "Cleaned up {} {} job results ({} files deleted)",
                        removedCount,
                        force ? "finished" : "expired",
                        filesDeleted);
            }
        } catch (Exception e) {
            log.error("Error during job cleanup: {}", e.getMessage(), e);
        }
        return new CleanupSummary(removedCount, filesDeleted, retainedCount);
    }

    /** Mirror the in-memory {@code JobResult} into the cluster-visible {@link JobStore}. */
    private void writeThrough(String jobId, JobResult result) {
        if (jobStore == null) {
            return;
        }
        // Locked, so a retry cannot overwrite a newer state with the one it read before
        synchronized (result) {
            if (jobResults.get(jobId) != result) {
                return; // Cleaned up meanwhile
            }
            try {
                jobStore.put(toEntry(jobId, result), timeLeft(result));
                unpublishedJobs.remove(jobId);
            } catch (RuntimeException ex) {
                unpublishedJobs.add(jobId);
                log.warn("JobStore write-through failed for job {}: {}", jobId, ex.getMessage());
            }
        }
    }

    /** The shared row must not outlive the files, which go by completion time. */
    private Duration timeLeft(JobResult result) {
        Duration full = Duration.ofMinutes(jobResultExpiryMinutes);
        // An expiry of zero means not kept at all, which the store does itself
        if (result.getCompletedAt() == null || !full.isPositive()) {
            return full;
        }
        Duration left = full.minus(Duration.between(result.getCompletedAt(), LocalDateTime.now()));
        return left.compareTo(MIN_SHARED_TIME) > 0 ? left : MIN_SHARED_TIME;
    }

    /** Without this, other nodes would report a finished job as running until its entry expires. */
    void publishMissedUpdates() {
        if (unpublishedJobs.isEmpty()
                || (clusterBackplane != null && !clusterBackplane.isHealthy())) {
            return;
        }
        for (String jobId : unpublishedJobs) {
            JobResult result = jobResults.get(jobId);
            if (result == null) {
                unpublishedJobs.remove(jobId);
            } else {
                writeThrough(jobId, result);
            }
        }
    }

    private JobStoreEntry toEntry(String jobId, JobResult result) {
        JobState state;
        if (result.isComplete()) {
            state = result.getError() != null ? JobState.FAILED : JobState.COMPLETE;
        } else {
            state = JobState.PENDING;
        }
        Instant createdAt = toInstant(result.getCreatedAt());
        Instant completedAt = toInstant(result.getCompletedAt());
        List<String> fileIds = new ArrayList<>();
        if (result.hasFiles()) {
            for (ResultFile rf : result.getAllResultFiles()) {
                fileIds.add(rf.getFileId());
            }
        }
        Map<String, String> meta = new HashMap<>(result.getMetadata());
        if (result.getNotes() != null && !result.getNotes().isEmpty()) {
            meta.put("notesCount", Integer.toString(result.getNotes().size()));
        }
        String owningNodeId = clusterBackplane == null ? "local" : clusterBackplane.localNodeId();
        return new JobStoreEntry(
                jobId,
                state,
                owningNodeId,
                createdAt,
                completedAt,
                result.getError(),
                fileIds,
                meta,
                sharedResult(result));
    }

    /** Lets other nodes answer for this job. Null, at no cost, unless nodes share their files. */
    private SharedResult sharedResult(JobResult result) {
        if (clusterBackplane == null
                || clusterBackplane.shouldRunLocalCleanup()
                || !fileStorage.isShared()) {
            return null;
        }
        String resultJson = null;
        if (result.getResult() != null) {
            try {
                String json = RESULT_MAPPER.writeValueAsString(result.getResult());
                resultJson = json.length() <= MAX_SHARED_RESULT_CHARS ? json : null;
            } catch (JacksonException e) {
                log.debug("Result of job {} cannot be shared", result.getJobId(), e);
            }
        }
        return new SharedResult(result.getAllResultFiles(), resultJson, result.getNotes());
    }

    /** Rebuilds a job another node ran; empty if its entry does not carry what that needs. */
    public static Optional<JobResult> fromPeer(JobStoreEntry entry) {
        SharedResult shared = entry.shared();
        if (shared == null) {
            return Optional.empty();
        }
        boolean hasFiles = shared.files() != null && !shared.files().isEmpty();
        if (entry.state() == JobState.COMPLETE && !hasFiles && shared.resultJson() == null) {
            return Optional.empty();
        }
        JobResult result = new JobResult();
        result.setJobId(entry.jobId());
        result.setComplete(entry.state() == JobState.COMPLETE || entry.state() == JobState.FAILED);
        result.setError(entry.error());
        result.setCreatedAt(toLocal(entry.createdAt()));
        result.setCompletedAt(toLocal(entry.completedAt()));
        if (hasFiles) {
            result.setResultFiles(shared.files());
        }
        if (shared.resultJson() != null) {
            result.setResult(RESULT_MAPPER.readValue(shared.resultJson(), Object.class));
        }
        if (shared.notes() != null) {
            shared.notes().forEach(result::addNote);
        }
        if (entry.resultMeta() != null) {
            entry.resultMeta()
                    .forEach(
                            (key, value) -> {
                                // Derived for the shared entry; the job itself does not have it
                                if (!"notesCount".equals(key)) {
                                    result.putMetadata(key, value);
                                }
                            });
        }
        return Optional.of(result);
    }

    private static LocalDateTime toLocal(Instant instant) {
        return instant == null ? null : LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
    }

    private Instant toInstant(LocalDateTime ldt) {
        return ldt == null ? null : ldt.atZone(ZoneId.systemDefault()).toInstant();
    }

    /** Shutdown the cleanup executor */
    @PreDestroy
    public void shutdown() {
        try {
            log.info("Shutting down job result cleanup executor");
            cleanupExecutor.shutdown();
            if (!cleanupExecutor.awaitTermination(5, TimeUnit.SECONDS)) {
                cleanupExecutor.shutdownNow();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            cleanupExecutor.shutdownNow();
        }
    }

    /** Check if a file is a ZIP file based on content type and filename */
    private boolean isZipFile(String contentType, String fileName) {
        if (contentType != null
                && ("application/zip".equals(contentType)
                        || "application/x-zip-compressed".equals(contentType))) {
            return true;
        }

        if (fileName != null && fileName.toLowerCase(Locale.ROOT).endsWith(".zip")) {
            return true;
        }

        return false;
    }

    /** Extract a ZIP file into individual files and store them */
    private List<ResultFile> extractZipToIndividualFiles(
            String zipFileId, String originalZipFileName) throws IOException {
        List<ResultFile> extractedFiles = new ArrayList<>();

        try (InputStream fileStream = fileStorage.retrieveInputStream(zipFileId);
                ZipInputStream zipIn =
                        ZipSecurity.createHardenedInputStream(
                                new BufferedInputStream(fileStream))) {
            ZipEntry entry;
            while ((entry = zipIn.getNextEntry()) != null) {
                if (!entry.isDirectory()) {
                    String contentType = determineContentType(entry.getName());
                    // storeInputStream returns the fileId and byte count - no extra stat needed
                    FileStorage.StoredFile stored =
                            fileStorage.storeInputStream(zipIn, entry.getName());

                    ResultFile resultFile =
                            ResultFile.builder()
                                    .fileId(stored.fileId())
                                    .fileName(entry.getName())
                                    .contentType(contentType)
                                    .fileSize(stored.size())
                                    .build();

                    extractedFiles.add(resultFile);
                    log.debug(
                            "Extracted file: {} (size: {} bytes)", entry.getName(), stored.size());
                }
                zipIn.closeEntry();
            }
        }

        // Clean up the original ZIP file after extraction
        try {
            fileStorage.deleteFile(zipFileId);
            log.debug("Cleaned up original ZIP file: {}", zipFileId);
        } catch (Exception e) {
            log.warn("Failed to clean up original ZIP file {}: {}", zipFileId, e.getMessage());
        }

        return extractedFiles;
    }

    /** Determine content type based on file extension */
    private String determineContentType(String fileName) {
        if (fileName == null) {
            return MediaType.APPLICATION_OCTET_STREAM_VALUE;
        }

        String lowerName = fileName.toLowerCase(Locale.ROOT);
        if (lowerName.endsWith(".pdf")) {
            return MediaType.APPLICATION_PDF_VALUE;
        } else if (lowerName.endsWith(".txt")) {
            return MediaType.TEXT_PLAIN_VALUE;
        } else if (lowerName.endsWith(".json")) {
            return MediaType.APPLICATION_JSON_VALUE;
        } else if (lowerName.endsWith(".xml")) {
            return MediaType.APPLICATION_XML_VALUE;
        } else if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) {
            return MediaType.IMAGE_JPEG_VALUE;
        } else if (lowerName.endsWith(".png")) {
            return MediaType.IMAGE_PNG_VALUE;
        } else {
            return MediaType.APPLICATION_OCTET_STREAM_VALUE;
        }
    }

    /**
     * Clean up files associated with a job result: both the results and the persistent input copy
     * an async submit made of the upload.
     *
     * @return The number of files actually deleted
     */
    private int cleanupJobFiles(JobResult result, String jobId) {
        int deleted = 0;
        // Clean up all result files
        if (result.hasFiles()) {
            for (ResultFile resultFile : result.getAllResultFiles()) {
                if (deleteJobFile(resultFile.getFileId(), jobId)) {
                    deleted++;
                }
            }
        }
        for (String inputFileId : result.getInputFileIds()) {
            if (deleteJobFile(inputFileId, jobId)) {
                deleted++;
            }
        }
        return deleted;
    }

    /**
     * Deletes as the system, not as the caller: an admin sweeping another user's jobs, or the
     * scheduled task running with no security context, is not the file's owner, and the
     * ownership-checked delete would throw and leave the file orphaned on disk. The job itself is
     * already authorised by the time we get here, and these ids come off that job, not the request.
     */
    private boolean deleteJobFile(String fileId, String jobId) {
        try {
            return fileStorage.deleteFileAsSystem(fileId);
        } catch (Exception e) {
            log.warn("Failed to delete file {} for job {}: {}", fileId, jobId, e.getMessage());
            return false;
        }
    }

    /** Find the ResultFile metadata for a given file ID by searching through all job results */
    public ResultFile findResultFileByFileId(String fileId) {
        for (JobResult jobResult : jobResults.values()) {
            if (jobResult.hasFiles()) {
                for (ResultFile resultFile : jobResult.getAllResultFiles()) {
                    if (fileId.equals(resultFile.getFileId())) {
                        return resultFile;
                    }
                }
            }
        }
        return null;
    }

    /**
     * Find the job key that owns a given file ID. Checks the local in-memory map first, then falls
     * back to the cluster-visible {@link JobStore}.
     *
     * @param fileId file identifier to look up
     * @return scoped job key if found, otherwise null
     */
    public String findJobKeyByFileId(String fileId) {
        for (Map.Entry<String, JobResult> entry : jobResults.entrySet()) {
            JobResult jobResult = entry.getValue();
            if (jobResult.hasFiles()) {
                for (ResultFile resultFile : jobResult.getAllResultFiles()) {
                    if (fileId.equals(resultFile.getFileId())) {
                        return entry.getKey();
                    }
                }
            }
        }
        if (jobStore != null) {
            // Propagate JobStore failures: returning null on a backplane outage would conflate
            // "no such file" with "lookup unavailable" and the caller would respond 404 to a
            // transient blip that should be retried. Let Spring's exception handler surface a
            // 5xx so clients know to retry.
            try {
                return jobStore.findJobIdByFileId(fileId).orElse(null);
            } catch (RuntimeException e) {
                log.warn("JobStore findJobIdByFileId failed for {}: {}", fileId, e.getMessage());
                throw e;
            }
        }
        return null;
    }
}
