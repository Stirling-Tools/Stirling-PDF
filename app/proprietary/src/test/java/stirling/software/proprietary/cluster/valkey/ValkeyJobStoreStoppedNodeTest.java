package stirling.software.proprietary.cluster.valkey;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import stirling.software.common.cluster.ClusterNode;
import stirling.software.common.cluster.JobStoreEntry;
import stirling.software.common.cluster.JobStoreEntry.JobState;

@Testcontainers(disabledWithoutDocker = true)
@EnabledIf("isDockerAvailable")
class ValkeyJobStoreStoppedNodeTest {

    private static final String MISSING = "stirling:node-missing:worker";

    @Container
    static final GenericContainer<?> VALKEY =
            new GenericContainer<>(DockerImageName.parse("valkey/valkey:8.0-alpine"))
                    .withExposedPorts(6379);

    private static LettuceConnectionFactory connections;
    private static StringRedisTemplate template;

    private ValkeyInstanceRegistry worker;
    private ValkeyJobStore store;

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
        worker = new ValkeyInstanceRegistry(template);
        store = new ValkeyJobStore(template);
        heartbeat(worker);
    }

    private void heartbeat(ValkeyInstanceRegistry registry) {
        registry.register(
                new ClusterNode("worker", "http://worker", Instant.now(), "BOTH"),
                Duration.ofMinutes(5));
    }

    private void job(JobState state, Instant createdAt) {
        store.put(
                new JobStoreEntry(
                        "job",
                        state,
                        "worker",
                        createdAt,
                        null,
                        null,
                        List.of("f"),
                        Map.of("k", "v")),
                Duration.ofMinutes(30));
    }

    private JobStoreEntry read() {
        return store.get("job").orElseThrow();
    }

    private void missingSince(Duration ago) {
        template.opsForValue().set(MISSING, "", ValkeyJobStore.MISSING_TTL.minus(ago));
    }

    @Test
    void aJobFailsOnceItsNodeHasBeenGoneForAMinute() {
        job(JobState.PENDING, Instant.now());
        worker.deregister("worker");

        assertEquals(JobState.PENDING, read().state(), "it may only have lost Valkey");
        missingSince(Duration.ofSeconds(50));
        assertEquals(JobState.PENDING, read().state());
        missingSince(Duration.ofSeconds(61));

        JobStoreEntry failed = read();
        assertEquals(JobState.FAILED, failed.state());
        assertEquals(ValkeyJobStore.NODE_STOPPED, failed.error());
        assertNotNull(failed.completedAt());
        assertEquals(List.of("f"), failed.fileIds());
        assertEquals(Map.of("k", "v"), failed.resultMeta());
        assertTrue(template.getExpire("stirling:job:job") > 0, "it still expires");
    }

    @Test
    void aJobNobodyLookedAtForALongTimeStillFails() {
        job(JobState.PENDING, Instant.now());
        worker.deregister("worker");
        assertEquals(JobState.PENDING, read().state());
        assertTrue(template.getExpire(MISSING) > Duration.ofMinutes(30).toSeconds());
        missingSince(Duration.ofMinutes(29));

        assertEquals(JobState.FAILED, read().state());
    }

    @Test
    void aNodeThatComesBackKeepsItsJobAndStartsTheCountAgain() {
        job(JobState.RUNNING, Instant.now());
        worker.deregister("worker");
        missingSince(Duration.ofSeconds(50));
        heartbeat(worker);

        assertEquals(JobState.RUNNING, read().state());
        worker.deregister("worker");
        assertEquals(JobState.RUNNING, read().state());
        long left = template.getExpire(MISSING);
        assertTrue(left > ValkeyJobStore.MISSING_TTL.toSeconds() - 10);
    }

    @Test
    void aSecondAbsenceIsCountedFromItsOwnStartEvenIfNobodyLookedInBetween() {
        job(JobState.RUNNING, Instant.now());
        worker.deregister("worker");
        missingSince(Duration.ofSeconds(120));
        heartbeat(worker);
        worker.deregister("worker");

        assertEquals(JobState.RUNNING, read().state());
    }

    @Test
    void aJobThatFinishesAfterAllLosesTheError() {
        job(JobState.RUNNING, Instant.now());
        worker.deregister("worker");
        missingSince(Duration.ofSeconds(61));
        assertEquals(JobState.FAILED, read().state());

        job(JobState.COMPLETE, Instant.now());
        assertEquals(JobState.COMPLETE, read().state());
        assertNull(read().error());
        assertNull(read().completedAt());
    }

    @Test
    void aFailedCheckStillReturnsTheJob() {
        job(JobState.RUNNING, Instant.now());
        template.opsForHash().put("stirling:nodes:worker", "startedAt", "not a time");

        assertEquals(JobState.RUNNING, read().state());
        assertEquals(1, store.all().size());
    }

    @Test
    void aRestartedNodeHasForgottenItsEarlierJobs() {
        job(JobState.PENDING, Instant.now().minusSeconds(120));
        assertEquals(JobState.FAILED, read().state());

        job(JobState.PENDING, Instant.now().plusSeconds(1));
        assertEquals(JobState.PENDING, read().state(), "this start runs it");
    }

    @Test
    void aListOfJobsShowsItToo() {
        job(JobState.PENDING, Instant.now());
        worker.deregister("worker");
        missingSince(Duration.ofSeconds(61));

        assertEquals(
                List.of(JobState.FAILED), store.all().stream().map(JobStoreEntry::state).toList());
    }

    @Test
    void aFinishedJobOutlivesItsNode() {
        job(JobState.COMPLETE, Instant.now().minusSeconds(120));
        worker.deregister("worker");
        missingSince(Duration.ofMinutes(5));

        assertEquals(JobState.COMPLETE, read().state());
    }

    @Test
    void aNodeOnAnEarlierVersionIsNotMistakenForARestartedOne() {
        template.opsForHash().delete("stirling:nodes:worker", "startedAt");
        job(JobState.PENDING, Instant.now().minusSeconds(120));

        assertEquals(JobState.PENDING, read().state());
    }
}
