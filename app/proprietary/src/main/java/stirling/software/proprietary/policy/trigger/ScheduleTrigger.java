package stirling.software.proprietary.policy.trigger;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.DistributedLock;
import stirling.software.common.cluster.DistributedLock.LockHandle;
import stirling.software.common.cluster.KeyValueCache;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.policy.engine.PolicyRunner;
import stirling.software.proprietary.policy.engine.SweepKind;
import stirling.software.proprietary.policy.model.PipelineInput;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.PolicyBinding;
import stirling.software.proprietary.policy.model.Schedule;
import stirling.software.proprietary.policy.store.PolicyStore;

import tools.jackson.databind.ObjectMapper;

/**
 * Fires policy inputs on a {@link Schedule}: a fixed-interval sweep pulls each due "schedule"
 * input, independently of the policy's other inputs.
 *
 * <p>On a single node last-fire times are in memory and reset on restart. In a cluster they are
 * shared, and the first node to claim a due time fires it.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ScheduleTrigger implements PolicyTrigger {

    private static final String TYPE = "schedule";

    private final PolicyStore policyStore;
    private final PolicyRunner policyRunner;
    private final ObjectMapper objectMapper;
    private final ApplicationProperties applicationProperties;

    private static final String CACHE_NAMESPACE = "policy-schedule";
    // Never released: a claimed due time must stay claimed while a slower node catches up.
    private static final Duration DUE_TIME_CLAIM = Duration.ofHours(1);
    // Short until the fire time is recorded, so a claim whose node stopped is soon free again.
    private static final Duration UNRECORDED_CLAIM = Duration.ofMinutes(1);
    private static final Duration SETUP_LEASE = Duration.ofMinutes(1);
    // Past the next due time, so a pause in sweeping does not lose the schedule's place.
    private static final Duration CACHE_MARGIN = Duration.ofDays(7);

    @Autowired(required = false)
    private ClusterBackplane clusterBackplane;

    @Autowired(required = false)
    private DistributedLock distributedLock;

    @Autowired(required = false)
    private KeyValueCache keyValueCache;

    private final Map<BindingKey, Instant> lastFiredByBinding = new ConcurrentHashMap<>();
    private volatile ScheduledExecutorService scheduler;

    /** Identifies a schedule binding: one input (by source) of one policy. */
    private record BindingKey(String policyId, String sourceId) {}

    @Override
    public String type() {
        return TYPE;
    }

    @Override
    public void validate(Policy policy, PipelineInput input) {
        ScheduleConfig.from(objectMapper, input.trigger().options());
    }

    @Override
    public synchronized void start() {
        if (scheduler != null) {
            return;
        }
        long sweepSeconds = applicationProperties.getPolicies().getScheduleSweepSeconds();
        scheduler =
                Executors.newSingleThreadScheduledExecutor(
                        Thread.ofVirtual().name("policy-schedule-", 0).factory());
        scheduler.scheduleAtFixedRate(
                this::safeSweep, sweepSeconds, sweepSeconds, TimeUnit.SECONDS);
        log.debug("Schedule trigger started (sweep every {}s)", sweepSeconds);
    }

    @Override
    public synchronized void stop() {
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
    }

    private void safeSweep() {
        try {
            sweep(Instant.now());
        } catch (RuntimeException e) {
            log.error("Schedule sweep failed: {}", e.getMessage(), e);
        }
    }

    /** Fire every scheduled input that is due as of {@code now}. Package-visible for testing. */
    void sweep(Instant now) {
        FireTimes fireTimes = isClustered() ? new SharedFireTimes() : new LocalFireTimes();
        for (PolicyBinding binding : policyStore.findBindingsByTriggerType(TYPE)) {
            try {
                fireIfDue(binding, fireTimes, now);
            } catch (RuntimeException e) {
                // One input's trouble must not hold up the others
                log.error(
                        "Scheduled input {}/{} could not be checked: {}",
                        binding.policy().id(),
                        binding.input().sourceId(),
                        e.getMessage(),
                        e);
            }
        }
    }

    private void fireIfDue(PolicyBinding binding, FireTimes fireTimes, Instant now) {
        Policy policy = binding.policy();
        PipelineInput input = binding.input();
        ScheduleConfig config;
        try {
            config = ScheduleConfig.from(objectMapper, input.trigger().options());
        } catch (IllegalArgumentException e) {
            log.warn(
                    "Scheduled input {}/{} is misconfigured: {}",
                    policy.id(),
                    input.sourceId(),
                    e.getMessage());
            return;
        }

        // Baseline a newly-seen binding to now so it does not fire immediately.
        BindingKey key = new BindingKey(policy.id(), input.sourceId());
        Instant last = fireTimes.lastOrBaseline(key, now, config);
        ZonedDateTime next = config.schedule().nextAfter(last.atZone(config.zone()));
        if (next.toInstant().isAfter(now)) {
            return;
        }
        ZonedDateTime later = config.schedule().nextAfter(next);
        while (!later.toInstant().isAfter(now)) {
            next = later;
            later = config.schedule().nextAfter(later);
        }
        if (!fireTimes.claim(key, next.toInstant(), config)) {
            return; // Another node is firing it.
        }
        log.info("Scheduled input {}/{} ({}) is due", policy.id(), input.sourceId(), policy.name());
        policyRunner.runInput(policy, input, SweepKind.FULL);
    }

    private boolean isClustered() {
        return clusterBackplane != null
                && !clusterBackplane.shouldRunLocalCleanup()
                && distributedLock != null
                && keyValueCache != null;
    }

    private interface FireTimes {
        Instant lastOrBaseline(BindingKey key, Instant now, ScheduleConfig config);

        /** Records the due time as fired; false when another node already has it. */
        boolean claim(BindingKey key, Instant dueAt, ScheduleConfig config);
    }

    private final class LocalFireTimes implements FireTimes {
        @Override
        public Instant lastOrBaseline(BindingKey key, Instant now, ScheduleConfig config) {
            return lastFiredByBinding.computeIfAbsent(key, id -> now);
        }

        @Override
        public boolean claim(BindingKey key, Instant dueAt, ScheduleConfig config) {
            lastFiredByBinding.put(key, dueAt);
            return true;
        }
    }

    private final class SharedFireTimes implements FireTimes {
        @Override
        public Instant lastOrBaseline(BindingKey key, Instant now, ScheduleConfig config) {
            Optional<String> last = keyValueCache.get(CACHE_NAMESPACE, cacheKey(key));
            if (last.isPresent()) {
                return Instant.parse(last.get());
            }
            // One node sets the start; overwriting it with a later one could skip a due time
            String setup = CACHE_NAMESPACE + ":" + cacheKey(key) + "@start";
            try (LockHandle held = distributedLock.tryAcquire(setup, SETUP_LEASE).orElse(null)) {
                if (held == null) {
                    return now;
                }
                last = keyValueCache.get(CACHE_NAMESPACE, cacheKey(key));
                if (last.isPresent()) {
                    return Instant.parse(last.get());
                }
                put(key, now, config);
                return now;
            }
        }

        @Override
        public boolean claim(BindingKey key, Instant dueAt, ScheduleConfig config) {
            String dueTime = CACHE_NAMESPACE + ":" + cacheKey(key) + "@" + dueAt;
            Optional<LockHandle> claim = distributedLock.tryAcquire(dueTime, UNRECORDED_CLAIM);
            if (claim.isEmpty()) {
                return false;
            }
            try {
                // Read again: a node that paused for longer than the claim lasts is out of date.
                Optional<String> last = keyValueCache.get(CACHE_NAMESPACE, cacheKey(key));
                if (last.isPresent() && !Instant.parse(last.get()).isBefore(dueAt)) {
                    return false;
                }
                if (!claim.get().renew(UNRECORDED_CLAIM)) {
                    return false; // Paused past the claim, so another node may have it.
                }
                put(key, dueAt, config);
                claim.get().renew(DUE_TIME_CLAIM);
                return true;
            } catch (RuntimeException e) {
                claim.get().release(); // Nothing fired, so let the next sweep try again.
                throw e;
            }
        }

        private void put(BindingKey key, Instant firedAt, ScheduleConfig config) {
            Instant next = config.schedule().nextAfter(firedAt.atZone(config.zone())).toInstant();
            keyValueCache.put(
                    CACHE_NAMESPACE,
                    cacheKey(key),
                    firedAt.toString(),
                    Duration.between(firedAt, next).plus(CACHE_MARGIN));
        }

        private static String cacheKey(BindingKey key) {
            // Encoded, since ids may contain the separator.
            return URLEncoder.encode(key.policyId(), StandardCharsets.UTF_8)
                    + "/"
                    + URLEncoder.encode(key.sourceId(), StandardCharsets.UTF_8);
        }
    }

    /**
     * Validated schedule-trigger options: the {@link Schedule} and the zone it runs in (UTC by
     * default).
     */
    record ScheduleConfig(Schedule schedule, ZoneId zone) {

        private static final String SCHEDULE_OPTION = "schedule";
        private static final String ZONE_OPTION = "zone";

        static ScheduleConfig from(ObjectMapper mapper, Map<String, Object> options) {
            Object scheduleNode = options.get(SCHEDULE_OPTION);
            if (scheduleNode == null) {
                throw new IllegalArgumentException("schedule trigger requires a 'schedule'");
            }
            Schedule schedule;
            try {
                schedule = mapper.convertValue(scheduleNode, Schedule.class);
            } catch (RuntimeException e) {
                throw new IllegalArgumentException("invalid schedule: " + rootMessage(e), e);
            }

            ZoneId zone = ZoneOffset.UTC;
            Object zoneNode = options.get(ZONE_OPTION);
            if (zoneNode != null && !zoneNode.toString().isBlank()) {
                try {
                    zone = ZoneId.of(zoneNode.toString());
                } catch (RuntimeException e) {
                    throw new IllegalArgumentException("invalid zone '" + zoneNode + "'");
                }
            }
            return new ScheduleConfig(schedule, zone);
        }

        private static String rootMessage(Throwable t) {
            Throwable cause = t;
            while (cause.getCause() != null) {
                cause = cause.getCause();
            }
            return cause.getMessage();
        }
    }
}
