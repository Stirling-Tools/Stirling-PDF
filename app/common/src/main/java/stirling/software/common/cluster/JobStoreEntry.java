package stirling.software.common.cluster;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import stirling.software.common.model.job.ResultFile;

/**
 * Cluster-visible projection of a job's status and result metadata, as persisted in {@link
 * JobStore}.
 *
 * @param owningNodeId the node id that originally executed the job
 * @param shared what another node needs to answer for this job; null outside a cluster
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

    /**
     * @param resultJson the result of a job that produced no files; null if it has none, or if it
     *     was too large to share
     */
    public record SharedResult(List<ResultFile> files, String resultJson, List<String> notes) {}

    /** Lifecycle states for a job as observed by the cluster. */
    public enum JobState {
        PENDING,
        RUNNING,
        COMPLETE,
        FAILED
    }
}
