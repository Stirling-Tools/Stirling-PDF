package stirling.software.saas.payg.repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.data.Param;

import stirling.software.saas.payg.job.ProcessingJob;
import stirling.software.saas.payg.model.JobStatus;

public interface ProcessingJobRepository extends JpaRepository<ProcessingJob, UUID> {

    List<ProcessingJob> findByOwnerUserIdAndStatus(Long ownerUserId, JobStatus status);

    /**
     * Jobs left {@code OPEN} past the workflow window; the stale-close scheduler picks these up.
     */
    @Query("SELECT j FROM ProcessingJob j WHERE j.status = :status AND j.lastStepAt < :cutoff")
    List<ProcessingJob> findStale(
            @Param("status") JobStatus status, @Param("cutoff") LocalDateTime cutoff);
}
