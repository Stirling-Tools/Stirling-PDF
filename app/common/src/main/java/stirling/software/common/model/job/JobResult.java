package stirling.software.common.model.job;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import com.fasterxml.jackson.annotation.JsonIgnore;

import io.micrometer.core.instrument.Metrics;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** Represents the result of a job execution. Used by the TaskManager to store job results. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class JobResult {

    /** The job ID */
    private String jobId;

    /** Flag indicating if the job is complete */
    private boolean complete;

    /** Error message if the job failed */
    private String error;

    /** List of result files for jobs that produce files */
    @JsonIgnore private List<ResultFile> resultFiles;

    /** Time when the job was created */
    private LocalDateTime createdAt;

    /** Time when the job was completed */
    private LocalDateTime completedAt;

    /** The actual result object, if not a file */
    private Object result;

    /**
     * Notes attached to this job for tracking purposes. Uses CopyOnWriteArrayList for thread safety
     * when notes are added concurrently.
     */
    private final List<String> notes = new CopyOnWriteArrayList<>();

    /** Key/value metadata that survives the write-through into the shared job store. */
    private final Map<String, String> metadata = new ConcurrentHashMap<>();

    /**
     * File ids of the persistent input copies made for this job. An async submit copies the upload
     * into FileStorage so the job can still read it after the request returns; without tracking
     * them here nothing would ever delete those copies.
     */
    @JsonIgnore private final List<String> inputFileIds = new CopyOnWriteArrayList<>();

    /**
     * Create a new JobResult with the given job ID
     *
     * @param jobId The job ID
     * @return A new JobResult
     */
    public static JobResult createNew(String jobId) {
        return JobResult.builder()
                .jobId(jobId)
                .complete(false)
                .createdAt(LocalDateTime.now())
                .build();
    }

    /**
     * Mark this job as complete with a general result
     *
     * @param result The result object
     */
    public void completeWithResult(Object result) {
        this.result = result;
        markFinished("success");
    }

    /**
     * Mark this job as failed with an error message
     *
     * @param error The error message
     */
    public void failWithError(String error) {
        this.error = error;
        markFinished("error");
    }

    /**
     * Mark this job as complete with multiple file results
     *
     * @param resultFiles The list of result files
     */
    public void completeWithFiles(List<ResultFile> resultFiles) {
        this.resultFiles = new ArrayList<>(resultFiles);
        markFinished("success");
    }

    // A worker can finish while the user cancels; synchronized so the job is still counted once
    private synchronized void markFinished(String outcome) {
        boolean first = !complete;
        completedAt = LocalDateTime.now();
        complete = true;
        // A background job answers 200 before it runs, so its failures show up only here
        if (first && createdAt != null) {
            Duration took = Duration.between(createdAt, completedAt);
            // Negative if the clock was set back meanwhile, and a timer drops those
            Metrics.timer("stirling.jobs.finished", "outcome", outcome)
                    .record(took.isNegative() ? Duration.ZERO : took);
        }
    }

    /**
     * Mark this job as complete with a single file result (convenience method)
     *
     * @param fileId The file ID of the result
     * @param fileName The file name
     * @param contentType The content type of the file
     * @param fileSize The size of the file in bytes
     */
    public void completeWithSingleFile(
            String fileId, String fileName, String contentType, long fileSize) {
        ResultFile resultFile =
                ResultFile.builder()
                        .fileId(fileId)
                        .fileName(fileName)
                        .contentType(contentType)
                        .fileSize(fileSize)
                        .build();
        completeWithFiles(List.of(resultFile));
    }

    /**
     * Check if this job has file results
     *
     * @return true if this job has file results, false otherwise
     */
    public boolean hasFiles() {
        return resultFiles != null && !resultFiles.isEmpty();
    }

    /**
     * Check if this job has multiple file results
     *
     * @return true if this job has multiple file results, false otherwise
     */
    public boolean hasMultipleFiles() {
        return resultFiles != null && resultFiles.size() > 1;
    }

    /**
     * Get all result files
     *
     * @return List of result files
     */
    public List<ResultFile> getAllResultFiles() {
        if (resultFiles != null && !resultFiles.isEmpty()) {
            return Collections.unmodifiableList(resultFiles);
        }
        return Collections.emptyList();
    }

    /**
     * Add a note to this job
     *
     * @param note The note to add
     */
    public void addNote(String note) {
        this.notes.add(note);
    }

    /**
     * Get all notes attached to this job
     *
     * @return An unmodifiable view of the notes list
     */
    public List<String> getNotes() {
        return Collections.unmodifiableList(notes);
    }

    /** Record a persistent input copy so job cleanup deletes it alongside the results. */
    public void addInputFileId(String fileId) {
        if (fileId != null && !fileId.isBlank() && !inputFileIds.contains(fileId)) {
            this.inputFileIds.add(fileId);
        }
    }

    /**
     * File ids of this job's persistent input copies.
     *
     * @return An unmodifiable view of the input file ids
     */
    public List<String> getInputFileIds() {
        return Collections.unmodifiableList(inputFileIds);
    }

    /** Attach a metadata value, e.g. a policy id so cluster peers can identify a policy run. */
    public void putMetadata(String key, String value) {
        if (key != null && value != null) {
            this.metadata.put(key, value);
        }
    }

    /** An unmodifiable view of this job's metadata. */
    public Map<String, String> getMetadata() {
        return Collections.unmodifiableMap(metadata);
    }
}
