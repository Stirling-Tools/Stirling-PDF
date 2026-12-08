package stirling.software.proprietary.controller.api;

import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;

import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.job.JobStats;
import stirling.software.common.service.JobQueue;
import stirling.software.common.service.TaskManager;
import stirling.software.common.web.ResponseEntity;

/**
 * Admin controller for job management. These endpoints require admin privileges and provide insight
 * into system jobs and queues.
 */
@RequiredArgsConstructor
@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/admin")
@RolesAllowed({"ROLE_ADMIN"})
@Tag(name = "Admin Job Management", description = "Admin-only Job  Management APIs")
public class AdminJobController {

    private final TaskManager taskManager;
    private final JobQueue jobQueue;

    /**
     * Get statistics about jobs in the system (admin only)
     *
     * @return Job statistics
     */
    @GET
    @Path("/job/stats")
    @Operation(summary = "Get job statistics")
    @RolesAllowed({"ROLE_ADMIN"})
    public ResponseEntity<JobStats> getJobStats() {
        JobStats stats = taskManager.getJobStats();
        log.info(
                "Admin requested job stats: {} active, {} completed jobs",
                stats.getActiveJobs(),
                stats.getCompletedJobs());
        return ResponseEntity.ok(stats);
    }

    /**
     * Get statistics about the job queue (admin only)
     *
     * @return Queue statistics
     */
    @GET
    @Path("/job/queue/stats")
    @Operation(summary = "Get job queue statistics")
    @RolesAllowed({"ROLE_ADMIN"})
    public ResponseEntity<?> getQueueStats() {
        Map<String, Object> queueStats = jobQueue.getQueueStats();
        log.info("Admin requested queue stats: {} queued jobs", queueStats.get("queuedJobs"));
        return ResponseEntity.ok(queueStats);
    }

    /**
     * Manually trigger cleanup of old jobs (admin only). Covers every user's jobs, unlike the
     * self-service {@code POST /api/v1/general/jobs/cleanup}, which only releases the caller's own.
     *
     * @param force Ignore the retention window and release every finished job now, rather than only
     *     those already past it
     * @return A response indicating how many jobs and files were cleaned up
     */
    @POST
    @Path("/job/cleanup")
    @Operation(
            summary = "Cleanup old jobs",
            description =
                    "Runs the job retention sweep now across all users. With force=true the"
                            + " retention window is ignored and every finished job is released"
                            + " immediately.")
    @RolesAllowed({"ROLE_ADMIN"})
    public ResponseEntity<?> cleanupOldJobs(@RestForm @DefaultValue("false") boolean force) {
        TaskManager.CleanupSummary summary =
                force
                        ? taskManager.cleanupFinishedJobsNow(jobId -> true)
                        : taskManager.cleanupOldJobs();

        log.info(
                "Admin triggered job cleanup (force={}): removed {} jobs and {} files, {} remaining",
                force,
                summary.jobsRemoved(),
                summary.filesDeleted(),
                summary.jobsRetained());

        return ResponseEntity.ok(
                Map.of(
                        "message", "Cleanup complete",
                        "removedJobs", summary.jobsRemoved(),
                        "filesDeleted", summary.filesDeleted(),
                        "remainingJobs", summary.jobsRetained()));
    }
}
