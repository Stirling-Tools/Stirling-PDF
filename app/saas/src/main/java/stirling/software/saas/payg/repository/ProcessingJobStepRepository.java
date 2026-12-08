package stirling.software.saas.payg.repository;

import java.util.List;
import java.util.UUID;

import stirling.software.proprietary.data.JpaRepository;

import stirling.software.saas.payg.job.ProcessingJobStep;

public interface ProcessingJobStepRepository extends JpaRepository<ProcessingJobStep, Long> {

    List<ProcessingJobStep> findByJobIdOrderByStartedAtAsc(UUID jobId);
}
