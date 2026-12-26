package stirling.software.common.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.JobStoreEntry;
import stirling.software.common.cluster.JobStoreEntry.JobState;
import stirling.software.common.cluster.inprocess.InProcessClusterBackplane;
import stirling.software.common.cluster.inprocess.InProcessJobStore;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.job.JobResult;
import stirling.software.common.model.job.ResultFile;

class TaskManagerJobStoreDelegationTest {

    @Mock private FileStorage fileStorage;

    private InProcessJobStore jobStore;
    private ClusterBackplane backplane;
    private TaskManager taskManager;

    @BeforeEach
    void setUp() {
        MockitoAnnotations.openMocks(this);
        jobStore = spy(new InProcessJobStore());
        backplane = new InProcessClusterBackplane(new ApplicationProperties());
        taskManager = new TaskManager(fileStorage, jobStore, backplane);
        ReflectionTestUtils.setField(taskManager, "jobResultExpiryMinutes", 30);
    }

    @Test
    void createTaskWritesPendingEntry() {
        taskManager.createTask("job-1");
        JobStoreEntry entry = jobStore.get("job-1").orElseThrow();
        assertEquals(JobState.PENDING, entry.state());
        assertEquals(backplane.localNodeId(), entry.owningNodeId());
    }

    @Test
    void setCompleteFlipsToComplete() {
        taskManager.createTask("job-2");
        taskManager.setResult("job-2", "ok");
        taskManager.setComplete("job-2");
        JobStoreEntry entry = jobStore.get("job-2").orElseThrow();
        assertEquals(JobState.COMPLETE, entry.state());
    }

    @Test
    void setErrorFlipsToFailed() {
        taskManager.createTask("job-3");
        taskManager.setError("job-3", "boom");
        JobStoreEntry entry = jobStore.get("job-3").orElseThrow();
        assertEquals(JobState.FAILED, entry.state());
        assertEquals("boom", entry.error());
    }

    @Test
    void cleanupOldJobsIsNoopWhenBackplaneIsNotInProcess() {
        ClusterBackplane mockedValkeyBackplane =
                new ClusterBackplane() {
                    @Override
                    public boolean isHealthy() {
                        return true;
                    }

                    @Override
                    public String backplaneType() {
                        return "valkey";
                    }

                    @Override
                    public String localNodeId() {
                        return "node-1";
                    }

                    @Override
                    public boolean shouldRunLocalCleanup() {
                        // Distributed backplanes own job TTL eviction themselves; this mock
                        // mirrors the real ValkeyClusterBackplane override of the default true.
                        return false;
                    }
                };
        TaskManager tm = new TaskManager(fileStorage, jobStore, mockedValkeyBackplane);
        ReflectionTestUtils.setField(tm, "jobResultExpiryMinutes", 30);
        tm.createTask("job-4");
        tm.setComplete("job-4");
        ageJobPastExpiry(tm, "job-4");
        tm.cleanupOldJobs();
        // cleanup must short-circuit before touching jobStore in cluster mode; the backplane
        // TTL owns expiry there. If the gate fired correctly, delete is never called.
        verify(jobStore, never()).delete(any());
    }

    @Test
    void cleanupOldJobsDeletesFromJobStoreWhenBackplaneIsInProcess() {
        taskManager.createTask("job-5");
        taskManager.setComplete("job-5");
        ageJobPastExpiry(taskManager, "job-5");
        taskManager.cleanupOldJobs();
        verify(jobStore).delete("job-5");
    }

    @SuppressWarnings("unchecked")
    private static void ageJobPastExpiry(TaskManager tm, String jobId) {
        var jobResults =
                (java.util.Map<String, JobResult>) ReflectionTestUtils.getField(tm, "jobResults");
        JobResult result = jobResults.get(jobId);
        ReflectionTestUtils.setField(result, "completedAt", LocalDateTime.now().minusHours(2));
        ReflectionTestUtils.setField(result, "complete", true);
    }

    private TaskManager clusteredTaskManager(boolean sharedFiles) {
        ClusterBackplane clustered = mock(ClusterBackplane.class);
        when(clustered.localNodeId()).thenReturn("node-a");
        when(clustered.shouldRunLocalCleanup()).thenReturn(false);
        when(clustered.isHealthy()).thenReturn(true);
        when(fileStorage.isShared()).thenReturn(sharedFiles);
        return new TaskManager(fileStorage, jobStore, clustered);
    }

    @Test
    void singleNodeOrLocalFiles_shareNothing() {
        when(fileStorage.isShared()).thenReturn(true);
        taskManager.setResult("single", Map.of("a", 1));
        assertNull(jobStore.get("single").orElseThrow().shared());

        clusteredTaskManager(false).setResult("local-files", "ok");
        assertNull(jobStore.get("local-files").orElseThrow().shared());
    }

    @Test
    void clusteredJob_canBeRebuiltByAPeer() {
        TaskManager node = clusteredTaskManager(true);
        node.setResult("json", Map.of("pages", 3));
        JobResult rebuilt = TaskManager.fromPeer(jobStore.get("json").orElseThrow()).orElseThrow();
        assertTrue(rebuilt.isComplete());
        assertEquals(Map.of("pages", 3), rebuilt.getResult());

        ResultFile file = new ResultFile("f", "a.pdf", "application/pdf", 9);
        node.setMultipleFileResults("files", List.of(file));
        rebuilt = TaskManager.fromPeer(jobStore.get("files").orElseThrow()).orElseThrow();
        assertEquals(List.of(file), rebuilt.getAllResultFiles());
    }

    @Test
    void resultTooLargeToShare_staysWithItsNode() {
        clusteredTaskManager(true).setResult("big", "x".repeat(2 * 1024 * 1024));
        assertTrue(TaskManager.fromPeer(jobStore.get("big").orElseThrow()).isEmpty());
    }

    @Test
    void resultFinishedWhileTheStoreWasDown_isPublishedOnceItIsBack() {
        TaskManager node = clusteredTaskManager(true);
        node.createTask("missed");
        doThrow(new IllegalStateException("down")).when(jobStore).put(any(), any());
        node.setResult("missed", "ok");
        assertEquals(JobState.PENDING, jobStore.get("missed").orElseThrow().state());

        doCallRealMethod().when(jobStore).put(any(), any());
        node.publishMissedUpdates();
        assertEquals(JobState.COMPLETE, jobStore.get("missed").orElseThrow().state());
    }

    @Test
    void aLateWriteDuringCleanup_doesNotBringTheJobBack() throws Exception {
        TaskManager node = clusteredTaskManager(true);
        node.setMultipleFileResults(
                "gone", List.of(new ResultFile("f", "a.pdf", "application/pdf", 9)));
        Thread late = new Thread(() -> node.addNote("gone", "late"));
        when(fileStorage.deleteFileAsSystem(any()))
                .thenAnswer(
                        call -> {
                            late.start();
                            long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
                            while (late.getState() != Thread.State.BLOCKED
                                    && System.nanoTime() < deadline) {
                                Thread.onSpinWait();
                            }
                            assertEquals(Thread.State.BLOCKED, late.getState());
                            return true;
                        });

        node.cleanupFinishedJobsNow(id -> true);
        late.join();

        assertTrue(jobStore.get("gone").isEmpty());
    }

    @Test
    void aWriteAfterCompletion_doesNotExtendTheSharedEntry() {
        TaskManager node = clusteredTaskManager(true);
        node.setResult("noted-late", "ok");
        node.getJobResult("noted-late").setCompletedAt(LocalDateTime.now().minusMinutes(20));
        node.addNote("noted-late", "late");

        ArgumentCaptor<Duration> kept = ArgumentCaptor.forClass(Duration.class);
        verify(jobStore, atLeastOnce()).put(any(), kept.capture());
        assertTrue(kept.getValue().compareTo(Duration.ofMinutes(10)) <= 0);
        assertTrue(kept.getValue().compareTo(Duration.ofMinutes(9)) > 0);
    }

    @Test
    void anExpiryOfZero_reachesTheStoreAsZero() {
        TaskManager node = clusteredTaskManager(true);
        ReflectionTestUtils.setField(node, "jobResultExpiryMinutes", 0);
        node.setResult("not-kept", "ok");
        verify(jobStore, atLeastOnce()).put(any(), eq(Duration.ZERO));
        verify(jobStore, never()).put(any(), argThat(Duration::isPositive));
    }

    @Test
    void cleanupThatCannotReachTheStore_keepsTheJobAndItsFiles() {
        TaskManager node = clusteredTaskManager(true);
        ResultFile file = new ResultFile("kept", "a.pdf", "application/pdf", 9);
        node.setMultipleFileResults("kept-job", List.of(file));
        doThrow(new IllegalStateException("down")).when(jobStore).delete(any());

        node.cleanupFinishedJobsNow(id -> true);

        verify(fileStorage, never()).deleteFileAsSystem(any());
        assertTrue(node.isComplete("kept-job"));
    }

    @Test
    void rebuiltJob_hasTheSameMetadataAsTheOriginal() {
        TaskManager node = clusteredTaskManager(true);
        node.createTask("noted");
        node.addNote("noted", "started");
        node.putMetadata("noted", "k", "v");
        node.setResult("noted", "ok");
        JobResult rebuilt = TaskManager.fromPeer(jobStore.get("noted").orElseThrow()).orElseThrow();
        assertEquals(Map.of("k", "v"), rebuilt.getMetadata());
    }
}
