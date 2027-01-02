package stirling.software.saas.payg.repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import stirling.software.saas.payg.job.ProcessingJob;
import stirling.software.saas.payg.model.JobStatus;

public interface ProcessingJobRepository extends JpaRepository<ProcessingJob, UUID> {

    List<ProcessingJob> findByOwnerUserIdAndStatus(Long ownerUserId, JobStatus status);

    /**
     * Closes up to {@code limit} jobs left {@code OPEN} since {@code cutoff} and returns their ids.
     * Skips rows another server is closing, so servers share the work instead of repeating it.
     */
    @Query(
            nativeQuery = true,
            value =
                    "UPDATE {h-schema}processing_job SET status = 'CLOSED', closed_at = :now"
                            + " WHERE job_id IN (SELECT job_id FROM {h-schema}processing_job"
                            + " WHERE status = 'OPEN' AND last_step_at < :cutoff"
                            + " LIMIT :limit FOR UPDATE SKIP LOCKED) RETURNING job_id")
    List<UUID> closeStale(
            @Param("cutoff") LocalDateTime cutoff,
            @Param("now") LocalDateTime now,
            @Param("limit") int limit);
}
