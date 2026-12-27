package stirling.software.proprietary.cluster.valkey;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.test.util.ReflectionTestUtils;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import stirling.software.common.cluster.ClusterNode;
import stirling.software.common.cluster.JobStoreEntry;
import stirling.software.common.cluster.JobStoreEntry.JobState;
import stirling.software.common.cluster.inprocess.LocalDiskFileStore;
import stirling.software.common.configuration.SchedulingConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.FileStorage;

/** Real Valkey; a shared folder stands in for the bucket. */
@Testcontainers(disabledWithoutDocker = true)
@EnabledIf("isDockerAvailable")
class ValkeyJobFileTrackerLiveTest {

    private static final Duration KEEP = Duration.ofMinutes(40);
    private static final Duration LATER = KEEP.plusMinutes(1);

    @Container
    static final GenericContainer<?> VALKEY =
            new GenericContainer<>(DockerImageName.parse("valkey/valkey:8.0-alpine"))
                    .withExposedPorts(6379);

    private static LettuceConnectionFactory connections;
    private static StringRedisTemplate template;

    @TempDir Path bucket;
    private LocalDiskFileStore files;
    private ValkeyInstanceRegistry registry;
    private ValkeyJobFileTracker survivor;

    static boolean isDockerAvailable() {
        return DockerClientFactory.instance().isDockerAvailable();
    }

    @BeforeAll
    static void connect() {
        connections =
                new LettuceConnectionFactory(
                        new RedisStandaloneConfiguration(
                                VALKEY.getHost(), VALKEY.getMappedPort(6379)));
        connections.afterPropertiesSet();
        template = new StringRedisTemplate(connections);
    }

    @AfterAll
    static void disconnect() {
        connections.destroy();
    }

    @BeforeEach
    void setUp() {
        template.getConnectionFactory().getConnection().serverCommands().flushAll();
        files = new LocalDiskFileStore(bucket.toString());
        registry = new ValkeyInstanceRegistry(template);
        survivor = node("survivor", 1);
    }

    private ValkeyJobFileTracker node(String id, long startedAt) {
        registry.register(
                new ClusterNode(id, "http://" + id, Instant.now(), "BOTH"), Duration.ofMinutes(5));
        return new ValkeyJobFileTracker(
                template, files, registry, new ValkeyJobStore(template), id, KEEP, startedAt);
    }

    private FileStorage storageOf(ValkeyJobFileTracker tracker) {
        FileStorage storage = new FileStorage(null, files, Optional.empty());
        ReflectionTestUtils.setField(storage, "tracker", tracker);
        return storage;
    }

    private String store(ValkeyJobFileTracker tracker) throws Exception {
        String id =
                storageOf(tracker)
                        .storeInputStream(new ByteArrayInputStream(new byte[] {1}), "a.pdf")
                        .fileId();
        tracker.close();
        return id;
    }

    private int sweepAt(Duration later) {
        return survivor.deleteLeftovers(Instant.now().plus(later));
    }

    @Test
    void aStoppedNodesFilesGoOnceTheirResultsHaveExpired() throws Exception {
        String file = store(node("gone", 1));
        registry.deregister("gone");

        assertEquals(0, sweepAt(Duration.ZERO));
        assertEquals(0, sweepAt(Duration.ofMinutes(30)));
        assertTrue(files.exists(file), "its results can still be downloaded");

        assertEquals(0, sweepAt(LATER), "missing once may only be a lost connection");
        assertTrue(files.exists(file));
        assertEquals(1, sweepAt(LATER));
        assertFalse(files.exists(file));
        assertEquals(0L, template.opsForZSet().zCard(ValkeyJobFileTracker.KEY));
    }

    @Test
    void aFileItsJobStillOffersIsKeptHoweverOld() throws Exception {
        String file = store(node("gone", 1));
        registry.deregister("gone");
        ValkeyJobStore jobs = new ValkeyJobStore(template);
        Instant now = Instant.now();
        jobs.put(
                new JobStoreEntry(
                        "slow", JobState.COMPLETE, "gone", now, now, null, List.of(file), Map.of()),
                Duration.ofMinutes(30));

        assertEquals(0, sweepAt(LATER));
        assertEquals(0, sweepAt(LATER));
        assertTrue(files.exists(file));

        jobs.delete("slow");
        assertEquals(1, sweepAt(LATER));
        assertFalse(files.exists(file));
    }

    @Test
    void aFileThatCouldNotBeDeletedIsTriedAgain() throws Exception {
        String file = store(node("gone", 1));
        registry.deregister("gone");
        files = spy(files);
        doReturn(false).when(files).delete(file);
        survivor = node("survivor", 1);

        sweepAt(LATER);
        assertEquals(0, sweepAt(LATER));
        assertEquals(1L, template.opsForZSet().zCard(ValkeyJobFileTracker.KEY));

        doCallRealMethod().when(files).delete(file);
        assertEquals(1, sweepAt(LATER));
        assertFalse(files.exists(file));
    }

    @Test
    void aRunningNodeKeepsItsFilesHoweverOld() throws Exception {
        String file = store(node("busy", 1));

        for (int i = 0; i < 3; i++) assertEquals(0, sweepAt(LATER));
        assertTrue(files.exists(file));
    }

    @Test
    void aNodeThatComesBackBetweenSweepsKeepsItsFiles() throws Exception {
        String file = store(node("blip", 1));
        registry.deregister("blip");
        assertEquals(0, sweepAt(LATER));
        node("blip", 1);
        assertEquals(0, sweepAt(LATER));
        registry.deregister("blip");
        assertEquals(0, sweepAt(LATER), "the count starts again");
        assertTrue(files.exists(file));
    }

    @Test
    void aFailedSweepInBetweenStartsTheCountAgain() throws Exception {
        String file = store(node("blip", 1));
        registry.deregister("blip");
        assertEquals(0, sweepAt(LATER));
        template.rename(ValkeyJobFileTracker.KEY, "aside");
        template.opsForValue().set(ValkeyJobFileTracker.KEY, "wrong type");
        assertThrows(RuntimeException.class, () -> sweepAt(LATER));
        template.rename("aside", ValkeyJobFileTracker.KEY);

        assertEquals(0, sweepAt(LATER));
        assertTrue(files.exists(file));
        assertEquals(1, sweepAt(LATER));
    }

    @Test
    void filesAreKeptForAsLongAsMcpOffersThem() {
        ApplicationProperties.Mcp mcp = new ApplicationProperties.Mcp();
        mcp.setResultTtlMinutes(60);
        assertEquals(Duration.ofMinutes(70), ValkeyJobFileTracker.keepFor(30, mcp));
        assertEquals(Duration.ofMinutes(100), ValkeyJobFileTracker.keepFor(90, mcp));
    }

    @Test
    void resultsKeptForWeeksAreStillCleanedUp() throws Exception {
        String file = store(node("gone", 1));
        registry.deregister("gone");
        survivor =
                new ValkeyJobFileTracker(
                        template,
                        files,
                        registry,
                        new ValkeyJobStore(template),
                        "survivor",
                        Duration.ofDays(14),
                        1);

        assertEquals(0, sweepAt(Duration.ofDays(13)));
        assertTrue(files.exists(file));
        assertEquals(0, sweepAt(Duration.ofDays(15)));
        assertEquals(1, sweepAt(Duration.ofDays(15)));
        assertFalse(files.exists(file));
    }

    @Test
    void aSlowSweepDoesNotHoldUpTheHeartbeat() throws Exception {
        CountDownLatch sweepStarted = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch beats = new CountDownLatch(3);
        StringRedisTemplate stuck = mock(StringRedisTemplate.class);
        when(stuck.opsForZSet())
                .thenAnswer(
                        call -> {
                            sweepStarted.countDown();
                            release.await(30, TimeUnit.SECONDS);
                            throw new IllegalStateException("released");
                        });
        ValkeyJobFileTracker slow =
                new ValkeyJobFileTracker(stuck, files, registry, null, "slow", KEEP, 1);
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment()
                    .getSystemProperties()
                    .put("stirling.job.leftoverSweepMs", "50");
            context.registerBean("slow", Object.class, () -> slow);
            context.registerBean(Heartbeat.class, () -> new Heartbeat(sweepStarted, beats));
            context.register(SchedulingConfig.class, Scheduling.class);
            context.refresh();

            assertTrue(beats.await(10, TimeUnit.SECONDS));
        } finally {
            release.countDown();
            System.clearProperty("stirling.job.leftoverSweepMs");
        }
    }

    @EnableScheduling
    static class Scheduling {}

    record Heartbeat(CountDownLatch sweepStarted, CountDownLatch beats) {
        @Scheduled(fixedDelay = 20)
        public void beat() {
            if (sweepStarted.getCount() == 0) beats.countDown();
        }
    }

    @Test
    void aRestartedNodeCleansUpAfterItsFormerSelf() throws Exception {
        String file = store(node("pod-0", 1));
        ValkeyJobFileTracker restarted = node("pod-0", 2);

        assertEquals(0, sweepAt(LATER));
        assertEquals(1, restarted.deleteLeftovers(Instant.now().plus(LATER)));
        assertFalse(files.exists(file));
    }

    @Test
    void aNodesOwnCleanUpLeavesNothingToSweep() throws Exception {
        ValkeyJobFileTracker gone = node("gone", 1);
        FileStorage storage = storageOf(gone);
        String file =
                storage.storeInputStream(new ByteArrayInputStream(new byte[] {1}), "a.pdf")
                        .fileId();
        storage.deleteFileAsSystem(file);
        gone.close();
        registry.deregister("gone");

        sweepAt(LATER);
        assertEquals(0, sweepAt(LATER));
        assertEquals(0L, template.opsForZSet().zCard(ValkeyJobFileTracker.KEY));
    }
}
