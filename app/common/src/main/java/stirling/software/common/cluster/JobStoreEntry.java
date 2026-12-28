package stirling.software.common.cluster;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;

import stirling.software.common.model.job.JobResult;
import stirling.software.common.model.job.ResultFile;

/**
 * Cluster-visible projection of a job's status and result metadata, as persisted in {@link
 * JobStore}.
 *
 * @param owningNodeId the node id that originally executed the job
 * @param shared what another node needs to answer for this job; null unless nodes share files
 */
public record JobStoreEntry(
        String jobId,
        JobState state,
        String owningNodeId,
        Instant createdAt,
        Instant completedAt,
        String error,
        List<String> fileIds,
        Map<String, String> resultMeta,
        SharedResult shared) {

    /**
     * @param result what a job without files returned; null if it was too large to share
     */
    public record SharedResult(List<ResultFile> files, Object result, List<String> notes) {}

    public JobStoreEntry(
            String jobId,
            JobState state,
            String owningNodeId,
            Instant createdAt,
            Instant completedAt,
            String error,
            List<String> fileIds,
            Map<String, String> resultMeta) {
        this(jobId, state, owningNodeId, createdAt, completedAt, error, fileIds, resultMeta, null);
    }

    /** Whether a node that did not run this job can still answer for it. */
    public boolean isServable() {
        return shared != null
                && (state != JobState.COMPLETE
                        || shared.result() != null
                        || !shared.files().isEmpty());
    }

    public JobResult toJobResult() {
        JobResult job =
                JobResult.builder()
                        .jobId(jobId)
                        .complete(state == JobState.COMPLETE || state == JobState.FAILED)
                        .error(error)
                        .createdAt(toLocal(createdAt))
                        .completedAt(toLocal(completedAt))
                        .resultFiles(shared.files())
                        .result(shared.result())
                        .build();
        shared.notes().forEach(job::addNote);
        resultMeta.forEach(job::putMetadata);
        return job;
    }

    private static LocalDateTime toLocal(Instant instant) {
        return instant == null ? null : LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
    }

    /** Lifecycle states for a job as observed by the cluster. */
    public enum JobState {
        PENDING,
        RUNNING,
        COMPLETE,
        FAILED
    }
}
