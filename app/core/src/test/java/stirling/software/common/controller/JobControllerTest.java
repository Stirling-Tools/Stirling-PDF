package stirling.software.common.controller;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.io.ByteArrayInputStream;
import java.util.Map;
import java.util.function.Predicate;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.mockito.Spy;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.util.ReflectionTestUtils;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.JobStore;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.job.JobResult;
import stirling.software.common.service.FileStorage;
import stirling.software.common.service.HeavyJobLimiter;
import stirling.software.common.service.JobOwnershipService;
import stirling.software.common.service.JobQueue;
import stirling.software.common.service.TaskManager;

class JobControllerTest {

    @Mock private TaskManager taskManager;

    @Mock private FileStorage fileStorage;

    @Mock private JobQueue jobQueue;

    @Spy private HeavyJobLimiter heavyJobLimiter = new HeavyJobLimiter(new ApplicationProperties());

    @Mock private HttpServletRequest request;

    @Mock private JobOwnershipService jobOwnershipService;

    @Mock private ClusterBackplane clusterBackplane;

    @Mock private JobStore jobStore;

    private MockHttpSession session;

    @InjectMocks private JobController controller;

    @BeforeEach
    void setUp() {
        MockitoAnnotations.openMocks(this);

        // Setup mock session for tests
        session = new MockHttpSession();
        when(request.getSession()).thenReturn(session);
    }

    @Test
    void testGetJobStatus_ExistingJob() {
        // Arrange
        String jobId = "test-job-id";
        JobResult mockResult = new JobResult();
        mockResult.setJobId(jobId);
        when(taskManager.getJobResult(jobId)).thenReturn(mockResult);

        // Act
        ResponseEntity<?> response = controller.getJobStatus(jobId);

        // Assert
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(mockResult, response.getBody());
    }

    @Test
    void testGetJobStatus_ExistingJobInQueue() {
        // Arrange
        String jobId = "test-job-id";
        JobResult mockResult = new JobResult();
        mockResult.setJobId(jobId);
        mockResult.setComplete(false);
        when(taskManager.getJobResult(jobId)).thenReturn(mockResult);
        when(jobQueue.isJobQueued(jobId)).thenReturn(true);
        when(jobQueue.getJobPosition(jobId)).thenReturn(3);

        // Act
        ResponseEntity<?> response = controller.getJobStatus(jobId);

        // Assert
        assertEquals(HttpStatus.OK, response.getStatusCode());

        @SuppressWarnings("unchecked")
        Map<String, Object> responseBody = (Map<String, Object>) response.getBody();
        assertEquals(mockResult, responseBody.get("jobResult"));

        @SuppressWarnings("unchecked")
        Map<String, Object> queueInfo = (Map<String, Object>) responseBody.get("queueInfo");
        assertTrue((Boolean) queueInfo.get("inQueue"));
        assertEquals(3, queueInfo.get("position"));
    }

    @Test
    void testGetJobStatus_NonExistentJob() {
        // Arrange
        String jobId = "non-existent-job";
        when(taskManager.getJobResult(jobId)).thenReturn(null);

        // Act
        ResponseEntity<?> response = controller.getJobStatus(jobId);

        // Assert
        assertEquals(HttpStatus.NOT_FOUND, response.getStatusCode());
    }

    @Test
    void testGetJobResult_CompletedSuccessfulWithObject() {
        // Arrange
        String jobId = "test-job-id";
        JobResult mockResult = new JobResult();
        mockResult.setJobId(jobId);
        mockResult.setComplete(true);
        String resultObject = "Test result";
        mockResult.completeWithResult(resultObject);

        when(taskManager.getJobResult(jobId)).thenReturn(mockResult);

        // Act
        ResponseEntity<?> response = controller.getJobResult(jobId);

        // Assert
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(resultObject, response.getBody());
    }

    @Test
    void testGetJobResult_CompletedSuccessfulWithFile() throws Exception {
        // Arrange
        String jobId = "test-job-id";
        String fileId = "file-id";
        String originalFileName = "test.pdf";
        String contentType = MediaType.APPLICATION_PDF_VALUE;
        byte[] fileContent = "Test file content".getBytes();

        JobResult mockResult = new JobResult();
        mockResult.setJobId(jobId);
        mockResult.completeWithSingleFile(
                fileId, originalFileName, contentType, fileContent.length);

        when(taskManager.getJobResult(jobId)).thenReturn(mockResult);
        when(fileStorage.retrieveInputStream(fileId))
                .thenReturn(new ByteArrayInputStream(fileContent));
        when(fileStorage.getFileSize(fileId)).thenReturn((long) fileContent.length);

        // Act
        ResponseEntity<?> response = controller.getJobResult(jobId);

        // Assert
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(contentType, response.getHeaders().getFirst("Content-Type"));
        assertTrue(
                response.getHeaders().getFirst("Content-Disposition").contains(originalFileName));
        assertEquals(fileContent.length, response.getHeaders().getContentLength());
        assertArrayEquals(
                fileContent,
                ((InputStreamResource) response.getBody()).getInputStream().readAllBytes());
    }

    @Test
    void testGetJobResult_CompletedWithError() {
        // Arrange
        String jobId = "test-job-id";
        String errorMessage = "Test error";

        JobResult mockResult = new JobResult();
        mockResult.setJobId(jobId);
        mockResult.failWithError(errorMessage);

        when(taskManager.getJobResult(jobId)).thenReturn(mockResult);

        // Act
        ResponseEntity<?> response = controller.getJobResult(jobId);

        // Assert
        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertTrue(response.getBody().toString().contains(errorMessage));
    }

    @Test
    void testGetJobResult_IncompleteJob() {
        // Arrange
        String jobId = "test-job-id";

        JobResult mockResult = new JobResult();
        mockResult.setJobId(jobId);
        mockResult.setComplete(false);

        when(taskManager.getJobResult(jobId)).thenReturn(mockResult);

        // Act
        ResponseEntity<?> response = controller.getJobResult(jobId);

        // Assert
        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertTrue(response.getBody().toString().contains("not complete"));
    }

    @Test
    void testGetJobResult_NonExistentJob() {
        // Arrange
        String jobId = "non-existent-job";
        when(taskManager.getJobResult(jobId)).thenReturn(null);

        // Act
        ResponseEntity<?> response = controller.getJobResult(jobId);

        // Assert
        assertEquals(HttpStatus.NOT_FOUND, response.getStatusCode());
    }

    @Test
    void testGetJobResult_ErrorRetrievingFile() throws Exception {
        // Arrange
        String jobId = "test-job-id";
        String fileId = "file-id";
        String originalFileName = "test.pdf";
        String contentType = MediaType.APPLICATION_PDF_VALUE;

        JobResult mockResult = new JobResult();
        mockResult.setJobId(jobId);
        mockResult.completeWithSingleFile(fileId, originalFileName, contentType, 1024L);

        when(taskManager.getJobResult(jobId)).thenReturn(mockResult);
        when(fileStorage.retrieveInputStream(fileId))
                .thenThrow(new RuntimeException("File not found"));

        // Act
        ResponseEntity<?> response = controller.getJobResult(jobId);

        // Assert
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode());
        assertTrue(response.getBody().toString().contains("Error retrieving file"));
    }

    /*
     * @Test void testGetJobStats() { // Arrange JobStats mockStats =
     * JobStats.builder() .totalJobs(10) .activeJobs(3) .completedJobs(7) .build();
     *
     * when(taskManager.getJobStats()).thenReturn(mockStats);
     *
     * // Act ResponseEntity<?> response = controller.getJobStats();
     *
     * // Assert assertEquals(HttpStatus.OK, response.getStatusCode());
     * assertEquals(mockStats, response.getBody()); }
     *
     * @Test void testCleanupOldJobs() { // Arrange when(taskManager.getJobStats())
     * .thenReturn(JobStats.builder().totalJobs(10).build())
     * .thenReturn(JobStats.builder().totalJobs(7).build());
     *
     * // Act ResponseEntity<?> response = controller.cleanupOldJobs();
     *
     * // Assert assertEquals(HttpStatus.OK, response.getStatusCode());
     *
     * @SuppressWarnings("unchecked") Map<String, Object> responseBody =
     * (Map<String, Object>) response.getBody(); assertEquals("Cleanup complete",
     * responseBody.get("message")); assertEquals(3,
     * responseBody.get("removedJobs")); assertEquals(7,
     * responseBody.get("remainingJobs"));
     *
     * verify(taskManager).cleanupOldJobs(); }
     *
     * @Test void testGetQueueStats() { // Arrange Map<String, Object>
     * mockQueueStats = Map.of( "queuedJobs", 5, "queueCapacity", 10,
     * "resourceStatus", "OK" );
     *
     * when(jobQueue.getQueueStats()).thenReturn(mockQueueStats);
     *
     * // Act ResponseEntity<?> response = controller.getQueueStats();
     *
     * // Assert assertEquals(HttpStatus.OK, response.getStatusCode());
     * assertEquals(mockQueueStats, response.getBody());
     * verify(jobQueue).getQueueStats(); }
     */
    @Test
    void testCancelJob_InQueue() {
        // Arrange
        String jobId = "job-in-queue";

        // Setup user session with job authorization
        java.util.Set<String> userJobIds = new java.util.HashSet<>();
        userJobIds.add(jobId);
        session.setAttribute("userJobIds", userJobIds);

        when(jobQueue.isJobQueued(jobId)).thenReturn(true);
        when(jobQueue.getJobPosition(jobId)).thenReturn(2);
        when(jobQueue.cancelJob(jobId)).thenReturn(true);
        when(taskManager.getJobResult(jobId)).thenReturn(new JobResult());

        // Act
        ResponseEntity<?> response = controller.cancelJob(jobId);

        // Assert
        assertEquals(HttpStatus.OK, response.getStatusCode());

        @SuppressWarnings("unchecked")
        Map<String, Object> responseBody = (Map<String, Object>) response.getBody();
        assertEquals("Job cancelled successfully", responseBody.get("message"));
        assertTrue((Boolean) responseBody.get("wasQueued"));
        assertEquals(2, responseBody.get("queuePosition"));

        verify(jobQueue).cancelJob(jobId);
        verify(taskManager).setError(jobId, "Job was cancelled by user");
    }

    @Test
    void testCancelJob_Running() {
        // Arrange
        String jobId = "job-running";
        JobResult jobResult = new JobResult();
        jobResult.setJobId(jobId);
        jobResult.setComplete(false);

        // Setup user session with job authorization
        java.util.Set<String> userJobIds = new java.util.HashSet<>();
        userJobIds.add(jobId);
        session.setAttribute("userJobIds", userJobIds);

        when(jobQueue.isJobQueued(jobId)).thenReturn(false);
        when(taskManager.getJobResult(jobId)).thenReturn(jobResult);

        // Act
        ResponseEntity<?> response = controller.cancelJob(jobId);

        // Assert
        assertEquals(HttpStatus.OK, response.getStatusCode());

        @SuppressWarnings("unchecked")
        Map<String, Object> responseBody = (Map<String, Object>) response.getBody();
        assertEquals("Job cancelled successfully", responseBody.get("message"));
        assertFalse((Boolean) responseBody.get("wasQueued"));
        assertEquals("n/a", responseBody.get("queuePosition"));

        verify(jobQueue, never()).cancelJob(jobId);
        verify(taskManager).setError(jobId, "Job was cancelled by user");
    }

    @Test
    void testCancelJob_NotFound() {
        // Arrange
        String jobId = "non-existent-job";

        // Setup user session with job authorization
        java.util.Set<String> userJobIds = new java.util.HashSet<>();
        userJobIds.add(jobId);
        session.setAttribute("userJobIds", userJobIds);

        when(jobQueue.isJobQueued(jobId)).thenReturn(false);
        when(taskManager.getJobResult(jobId)).thenReturn(null);

        // Act
        ResponseEntity<?> response = controller.cancelJob(jobId);

        // Assert
        assertEquals(HttpStatus.NOT_FOUND, response.getStatusCode());
    }

    @Test
    void testCancelJob_AlreadyComplete() {
        // Arrange
        String jobId = "completed-job";
        JobResult jobResult = new JobResult();
        jobResult.setJobId(jobId);
        jobResult.setComplete(true);

        // Setup user session with job authorization
        java.util.Set<String> userJobIds = new java.util.HashSet<>();
        userJobIds.add(jobId);
        session.setAttribute("userJobIds", userJobIds);

        when(jobQueue.isJobQueued(jobId)).thenReturn(false);
        when(taskManager.getJobResult(jobId)).thenReturn(jobResult);

        // Act
        ResponseEntity<?> response = controller.cancelJob(jobId);

        // Assert
        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());

        @SuppressWarnings("unchecked")
        Map<String, Object> responseBody = (Map<String, Object>) response.getBody();
        assertEquals("Cannot cancel job that is already complete", responseBody.get("message"));
    }

    @Test
    void testCancelJob_Unauthorized() {
        // Note: This test validates authorization when security is enabled.
        // When security is disabled (jobOwnershipService == null), all jobs are accessible.
        // This test assumes security is enabled by mocking the jobOwnershipService.

        String jobId = "unauthorized-job";
        JobResult jobResult = new JobResult();
        jobResult.setJobId(jobId);
        jobResult.setComplete(false);

        // Setup user session with job authorization for cancel tests
        java.util.Set<String> userJobIds = new java.util.HashSet<>();
        userJobIds.add(jobId);
        session.setAttribute("userJobIds", userJobIds);

        when(jobQueue.isJobQueued(jobId)).thenReturn(false);
        when(taskManager.getJobResult(jobId)).thenReturn(jobResult);

        // Act - without security enabled, this will succeed
        ResponseEntity<?> response = controller.cancelJob(jobId);

        // Assert - when security is disabled, all jobs are accessible
        assertEquals(HttpStatus.OK, response.getStatusCode());

        @SuppressWarnings("unchecked")
        Map<String, Object> responseBody = (Map<String, Object>) response.getBody();
        assertEquals("Job cancelled successfully", responseBody.get("message"));

        verify(taskManager).setError(jobId, "Job was cancelled by user");
    }

    @Test
    void testDownloadFile_ForbiddenWhenFileOwnedByAnotherUser() throws Exception {
        String fileId = "file-id";

        ReflectionTestUtils.setField(controller, "jobOwnershipService", jobOwnershipService);
        when(taskManager.findJobKeyByFileId(fileId)).thenReturn("other-user:job-id");
        when(jobOwnershipService.validateJobAccess("other-user:job-id")).thenReturn(false);

        ResponseEntity<?> response = controller.downloadFile(fileId);

        assertEquals(HttpStatus.FORBIDDEN, response.getStatusCode());
        verify(fileStorage, never()).retrieveBytes(eq(fileId));
    }

    @Test
    void testGetFileMetadata_ForbiddenWhenFileOwnedByAnotherUser() throws Exception {
        String fileId = "file-id";

        ReflectionTestUtils.setField(controller, "jobOwnershipService", jobOwnershipService);
        when(taskManager.findJobKeyByFileId(fileId)).thenReturn("other-user:job-id");
        when(jobOwnershipService.validateJobAccess("other-user:job-id")).thenReturn(false);

        ResponseEntity<?> response = controller.getFileMetadata(fileId);

        assertEquals(HttpStatus.FORBIDDEN, response.getStatusCode());
        verify(fileStorage, never()).getFileSize(eq(fileId));
    }

    @Test
    void testCleanupFinishedJobs_ReportsWhatWasReleased() {
        when(taskManager.cleanupFinishedJobsNow(any()))
                .thenReturn(new TaskManager.CleanupSummary(2, 5, 1));

        ResponseEntity<?> response = controller.cleanupFinishedJobs();

        assertEquals(HttpStatus.OK, response.getStatusCode());
        @SuppressWarnings("unchecked")
        Map<String, Object> body = (Map<String, Object>) response.getBody();
        assertEquals(2, body.get("jobsRemoved"));
        assertEquals(5, body.get("filesDeleted"));
        assertEquals(1, body.get("jobsRetained"));
    }

    @Test
    void testCleanupFinishedJobs_OnlySweepsJobsTheCallerOwns() {
        ReflectionTestUtils.setField(controller, "jobOwnershipService", jobOwnershipService);
        when(jobOwnershipService.validateJobAccess("me:job")).thenReturn(true);
        when(jobOwnershipService.validateJobAccess("someone-else:job"))
                .thenThrow(new SecurityException("not yours"));
        when(taskManager.cleanupFinishedJobsNow(any()))
                .thenReturn(new TaskManager.CleanupSummary(1, 1, 1));

        controller.cleanupFinishedJobs();

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Predicate<String>> filter = ArgumentCaptor.forClass(Predicate.class);
        verify(taskManager).cleanupFinishedJobsNow(filter.capture());
        assertTrue(filter.getValue().test("me:job"));
        assertFalse(
                filter.getValue().test("someone-else:job"),
                "A job the caller cannot access must be left in place");
    }

    @Test
    void testCleanupFinishedJobs_SweepsEverythingWhenSecurityIsDisabled() {
        when(taskManager.cleanupFinishedJobsNow(any()))
                .thenReturn(new TaskManager.CleanupSummary(3, 3, 0));

        controller.cleanupFinishedJobs();

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Predicate<String>> filter = ArgumentCaptor.forClass(Predicate.class);
        verify(taskManager).cleanupFinishedJobsNow(filter.capture());
        assertTrue(filter.getValue().test("any-job-id"));
    }

    @Test
    void statusOfAWaitingHeavyJobShowsItsPosition() {
        when(taskManager.getJobResult("waiting")).thenReturn(new JobResult());
        when(jobOwnershipService.validateJobAccess("waiting")).thenReturn(true);
        doReturn(2).when(heavyJobLimiter).getPosition("waiting");

        Map<?, ?> body = (Map<?, ?>) controller.getJobStatus("waiting").getBody();

        assertEquals(Map.of("inQueue", true, "position", 2), body.get("queueInfo"));
    }

    @Test
    void cancellingAWaitingHeavyJobTakesItOutOfTheLine() {
        when(taskManager.getJobResult("waiting")).thenReturn(new JobResult());
        when(jobOwnershipService.validateJobAccess("waiting")).thenReturn(true);
        doReturn(2).when(heavyJobLimiter).getPosition("waiting");
        doReturn(true).when(heavyJobLimiter).cancel("waiting");

        Map<?, ?> body = (Map<?, ?>) controller.cancelJob("waiting").getBody();

        assertEquals(true, body.get("wasQueued"));
        assertEquals(2, body.get("queuePosition"));
        verify(taskManager).setError("waiting", "Job was cancelled by user");
    }
}
