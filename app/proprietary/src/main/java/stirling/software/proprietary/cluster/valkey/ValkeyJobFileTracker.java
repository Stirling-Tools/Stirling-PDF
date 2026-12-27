package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations.TypedTuple;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import jakarta.annotation.PreDestroy;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.FileStore;
import stirling.software.common.cluster.InstanceRegistry;
import stirling.software.common.cluster.JobFileTracker;
import stirling.software.common.cluster.JobStore;
import stirling.software.common.model.ApplicationProperties;

/**
 * Each node deletes its own jobs' files, from memory. This keeps the same list in Valkey, so the
 * others can delete what a node that stopped, crashed or restarted left behind.
 */
@Component
@ConditionalOnValkeyBackplane
@ConditionalOnProperty(prefix = "cluster", name = "artifactStore", havingValue = "s3")
@Slf4j
public class ValkeyJobFileTracker implements JobFileTracker {

    static final String KEY = "stirling:job-files";

    // Counted from when a file may go, so a file that can never be deleted is not listed forever
    private static final Duration FORGET_AFTER = Duration.ofDays(7);
    private static final Duration GRACE = Duration.ofMinutes(10);
    // While Valkey is slow or down, updates past this are dropped rather than fill the memory
    private static final int MAX_WAITING = 10_000;

    private final StringRedisTemplate template;
    private final FileStore fileStore;
    private final InstanceRegistry registry;
    private final JobStore jobStore;
    private final String nodeId;
    private final Duration keep;
    // A restart can keep the node id but forgets its jobs, so each start counts as its own owner
    private final long startedAt;
    private final ExecutorService executor =
            new ThreadPoolExecutor(
                    1,
                    1,
                    0,
                    TimeUnit.SECONDS,
                    new LinkedBlockingQueue<>(MAX_WAITING),
                    Thread.ofVirtual().name("job-files-", 0).factory(),
                    new ThreadPoolExecutor.DiscardPolicy());

    private final AtomicBoolean sweeping = new AtomicBoolean();
    private Set<String> missingLastSweep = Set.of();

    private record Entry(String member, String node, long startedAt, String fileId) {
        static Entry of(TypedTuple<String> tuple) {
            String member = tuple.getValue();
            int slash = member.lastIndexOf('/');
            int at = member.lastIndexOf('@', slash);
            return new Entry(
                    member,
                    member.substring(0, at),
                    Long.parseLong(member.substring(at + 1, slash)),
                    member.substring(slash + 1));
        }
    }

    @Autowired
    public ValkeyJobFileTracker(
            StringRedisTemplate template,
            FileStore fileStore,
            InstanceRegistry registry,
            JobStore jobStore,
            ClusterBackplane backplane,
            @Value("${stirling.jobResultExpiryMinutes:30}") int jobResultExpiryMinutes,
            ApplicationProperties applicationProperties) {
        this(
                template,
                fileStore,
                registry,
                jobStore,
                backplane.localNodeId(),
                keepFor(jobResultExpiryMinutes, applicationProperties.getMcp()),
                System.currentTimeMillis());
    }

    /** MCP files are stored the same way but can be offered for longer than job results. */
    static Duration keepFor(int jobResultExpiryMinutes, ApplicationProperties.Mcp mcp) {
        return Duration.ofMinutes(Math.max(jobResultExpiryMinutes, mcp.getResultTtlMinutes()))
                .plus(GRACE);
    }

    ValkeyJobFileTracker(
            StringRedisTemplate template,
            FileStore fileStore,
            InstanceRegistry registry,
            JobStore jobStore,
            String nodeId,
            Duration keep,
            long startedAt) {
        this.template = template;
        this.fileStore = fileStore;
        this.registry = registry;
        this.jobStore = jobStore;
        this.nodeId = nodeId;
        this.keep = keep;
        this.startedAt = startedAt;
    }

    @Override
    public void stored(String fileId) {
        long now = System.currentTimeMillis();
        inBackground(() -> template.opsForZSet().add(KEY, member(fileId), now));
    }

    @Override
    public void deleted(String fileId) {
        inBackground(() -> template.opsForZSet().remove(KEY, member(fileId)));
    }

    private String member(String fileId) {
        return nodeId + "@" + startedAt + "/" + fileId;
    }

    /** Never slows or fails a job: a file missing here only waits for the bucket's own expiry. */
    private void inBackground(Runnable update) {
        executor.execute(
                () -> {
                    try {
                        update.run();
                    } catch (RuntimeException e) {
                        log.debug("Could not update the shared job file list: {}", e.getMessage());
                    }
                });
    }

    /**
     * At a fixed rate it gets its own thread; a fixed delay would hold up this node's heartbeat.
     */
    @Scheduled(
            initialDelayString = "${stirling.job.leftoverSweepMs:600000}",
            fixedRateString = "${stirling.job.leftoverSweepMs:600000}")
    public void sweep() {
        if (!sweeping.compareAndSet(false, true)) return;
        try {
            int deleted = deleteLeftovers(Instant.now());
            if (deleted > 0) log.info("Deleted {} job files left by stopped nodes", deleted);
        } catch (RuntimeException e) {
            log.warn("Could not clean up after stopped nodes, will retry: {}", e.getMessage());
        } finally {
            sweeping.set(false);
        }
    }

    synchronized int deleteLeftovers(Instant now) {
        // Cleared first: a sweep that fails must not count towards two in a row
        Set<String> missingBefore = missingLastSweep;
        missingLastSweep = Set.of();
        var list = template.opsForZSet();
        list.removeRangeByScore(KEY, 0, now.minus(keep).minus(FORGET_AFTER).toEpochMilli());
        Set<TypedTuple<String>> old =
                list.rangeByScoreWithScores(KEY, 0, now.minus(keep).toEpochMilli());
        Map<String, List<Entry>> byNode = new HashMap<>();
        for (TypedTuple<String> tuple : old == null ? Set.<TypedTuple<String>>of() : old) {
            Entry entry = Entry.of(tuple);
            byNode.computeIfAbsent(entry.node(), n -> new ArrayList<>()).add(entry);
        }
        // Looks for every node before the slow deletes, so two looks are a whole interval apart
        Set<String> missing = new HashSet<>();
        List<Entry> leftovers = new ArrayList<>();
        for (var node : byNode.entrySet()) {
            if (node.getKey().equals(nodeId)) {
                node.getValue().stream()
                        .filter(e -> e.startedAt() < startedAt)
                        .forEach(leftovers::add);
            } else if (registry.lookup(node.getKey()).isEmpty()) {
                // Missing twice in a row, so a node that only lost Valkey for a moment is spared
                missing.add(node.getKey());
                if (missingBefore.contains(node.getKey())) leftovers.addAll(node.getValue());
            }
        }
        int deleted = 0;
        for (Entry entry : leftovers) {
            if (delete(entry)) deleted++;
        }
        missingLastSweep = missing;
        return deleted;
    }

    /** The file goes first: stopping halfway leaves the entry for the next sweep to finish. */
    private boolean delete(Entry entry) {
        // A long job can finish well after storing a file, and still offer it
        if (jobStore.findJobIdByFileId(entry.fileId()).isPresent()) return false;
        if (!fileStore.delete(entry.fileId())) return false;
        Long removed = template.opsForZSet().remove(KEY, entry.member());
        return removed != null && removed > 0;
    }

    /** Writes what is waiting, but an unreachable Valkey must not hold up a shutdown. */
    @PreDestroy
    void close() throws InterruptedException {
        executor.shutdown();
        if (!executor.awaitTermination(2, TimeUnit.SECONDS)) executor.shutdownNow();
    }
}
