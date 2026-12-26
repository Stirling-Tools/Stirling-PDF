package stirling.software.proprietary.policy.trigger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.cluster.inprocess.InProcessKeyValueCache;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.policy.engine.PolicyRunner;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.PipelineInput;
import stirling.software.proprietary.policy.model.PipelineStep;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.PolicyBinding;
import stirling.software.proprietary.policy.model.Schedule;
import stirling.software.proprietary.policy.model.TriggerConfig;
import stirling.software.proprietary.policy.store.PolicyStore;

import tools.jackson.databind.json.JsonMapper;

/**
 * Tests for {@link ScheduleTrigger}'s due-firing logic via the package-visible {@code
 * sweep(Instant)}. The trigger only decides when an input is due; pulling the source and starting
 * runs is the {@link PolicyRunner}'s job, so these assert it delegates to the runner per binding.
 * Schedules default to UTC, so explicit UTC instants make these deterministic.
 */
@ExtendWith(MockitoExtension.class)
class ScheduleTriggerTest {

    @Mock private PolicyStore policyStore;
    @Mock private PolicyRunner policyRunner;

    private ScheduleTrigger trigger;

    @BeforeEach
    void setUp() {
        trigger =
                new ScheduleTrigger(
                        policyStore,
                        policyRunner,
                        JsonMapper.builder().build(),
                        new ApplicationProperties());
    }

    @Test
    void firesOncePerScheduleWhenItComesDue() {
        PolicyBinding binding = scheduled("p1", new Schedule.Every(1, Schedule.Unit.MINUTES));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));

        Instant t0 = Instant.parse("2026-06-05T10:00:30Z");
        trigger.sweep(t0); // first sight: baseline, must not fire immediately
        verify(policyRunner, never()).runInput(any(), any(), any());

        trigger.sweep(t0.plusSeconds(120)); // the one-minute mark has passed
        verify(policyRunner, times(1)).runInput(eq(binding.policy()), eq(binding.input()), any());
    }

    @Test
    void inACluster_eachDueTimeFiresOnOneNodeOnly() {
        PolicyBinding binding = scheduled("p1", new Schedule.Every(1, Schedule.Unit.MINUTES));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));
        InProcessKeyValueCache cache = new InProcessKeyValueCache();
        ScheduleTrigger a = clustered(cache);
        ScheduleTrigger b = clustered(cache);

        Instant t0 = Instant.parse("2026-06-05T10:00:00Z");
        a.sweep(t0);
        b.sweep(t0.plusSeconds(30)); // started later, but shares the first node's baseline
        a.sweep(t0.plusSeconds(61));
        b.sweep(t0.plusSeconds(91));
        verify(policyRunner, times(1)).runInput(any(), any(), any());

        // A node that restarts, or takes over from a dead one, carries on from the same place.
        clustered(cache).sweep(t0.plusSeconds(121));
        verify(policyRunner, times(2)).runInput(any(), any(), any());
    }

    @Test
    void inACluster_aNodeSettingUpLaterDoesNotSkipTheFirstDueTime() {
        PolicyBinding binding = scheduled("p1", new Schedule.Every(1, Schedule.Unit.MINUTES));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));
        InProcessKeyValueCache cache = spy(new InProcessKeyValueCache());
        String key = "p1/" + binding.input().sourceId();
        Instant t0 = Instant.parse("2026-06-05T10:00:59Z");
        clustered(cache).sweep(t0);

        // The second node looked before the first one had written its start
        doReturn(Optional.empty()).doCallRealMethod().when(cache).get("policy-schedule", key);
        clustered(cache).sweep(t0.plusSeconds(2));
        assertEquals(Optional.of(t0.toString()), cache.get("policy-schedule", key));
    }

    @Test
    void inACluster_aNodeActingOnAnOldReadingDoesNotFireAgain() {
        PolicyBinding binding = scheduled("p1", new Schedule.Every(1, Schedule.Unit.MINUTES));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));
        InProcessKeyValueCache cache = spy(new InProcessKeyValueCache());
        String key = "p1/" + binding.input().sourceId();
        Instant t0 = Instant.parse("2026-06-05T10:00:00Z");
        ScheduleTrigger live = clustered(cache);
        live.sweep(t0);
        live.sweep(t0.plusSeconds(61));

        // The other node read the time before that run was recorded, then paused
        doReturn(Optional.of(t0.toString()))
                .doCallRealMethod()
                .when(cache)
                .get("policy-schedule", key);
        clustered(cache).sweep(t0.plusSeconds(61));

        verify(policyRunner, times(1)).runInput(any(), any(), any());
        assertEquals(Optional.of(t0.plusSeconds(60).toString()), cache.get("policy-schedule", key));
    }

    @Test
    void inACluster_aFailedWriteIsRetriedAndDoesNotHoldUpOtherInputs() {
        PolicyBinding failing = scheduled("p1", new Schedule.Every(1, Schedule.Unit.MINUTES));
        PolicyBinding other = scheduled("p2", new Schedule.Every(1, Schedule.Unit.MINUTES));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(failing, other));
        InProcessKeyValueCache cache = spy(new InProcessKeyValueCache());
        ScheduleTrigger node = clustered(cache);
        Instant t0 = Instant.parse("2026-06-05T10:00:00Z");
        node.sweep(t0);

        doThrow(new IllegalStateException("down"))
                .doCallRealMethod()
                .when(cache)
                .replace(any(), startsWith("p1/"), any(), any(), any());
        node.sweep(t0.plusSeconds(61));
        verify(policyRunner, never()).runInput(eq(failing.policy()), any(), any());
        verify(policyRunner, times(1)).runInput(eq(other.policy()), any(), any());

        node.sweep(t0.plusSeconds(91));
        verify(policyRunner, times(1)).runInput(eq(failing.policy()), any(), any());
    }

    private ScheduleTrigger clustered(InProcessKeyValueCache cache) {
        ClusterBackplane backplane = mock(ClusterBackplane.class);
        when(backplane.shouldRunLocalCleanup()).thenReturn(false);
        ScheduleTrigger node =
                new ScheduleTrigger(
                        policyStore,
                        policyRunner,
                        JsonMapper.builder().build(),
                        new ApplicationProperties());
        ReflectionTestUtils.setField(node, "clusterBackplane", backplane);
        ReflectionTestUtils.setField(node, "keyValueCache", cache);
        return node;
    }

    @Test
    void anIntervalMatchingTheSweepPeriodFiresEverySweepDespiteJitter() {
        PolicyBinding binding = scheduled("p1", new Schedule.Every(1, Schedule.Unit.MINUTES));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));

        Instant t0 = Instant.parse("2026-06-05T10:00:00Z");
        trigger.sweep(t0); // baseline
        // The sweep that fires runs a few ms late (scheduler jitter)...
        trigger.sweep(t0.plusSeconds(60).plusMillis(5));
        verify(policyRunner, times(1)).runInput(eq(binding.policy()), eq(binding.input()), any());

        // ...and the next sweep lands exactly on the 60s grid. Anchoring lastFired to the due
        // time (not the jittered observation) means this must still fire, not alias to skip.
        trigger.sweep(t0.plusSeconds(120));
        verify(policyRunner, times(2)).runInput(eq(binding.policy()), eq(binding.input()), any());
    }

    @Test
    void aGapFiresOnceNotOncePerMissedInterval() {
        PolicyBinding binding = scheduled("p1", new Schedule.Every(1, Schedule.Unit.MINUTES));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));

        Instant t0 = Instant.parse("2026-06-05T10:00:00Z");
        trigger.sweep(t0); // baseline
        // Ten minutes of downtime: nine missed due points collapse into one firing.
        trigger.sweep(t0.plusSeconds(600));
        verify(policyRunner, times(1)).runInput(eq(binding.policy()), eq(binding.input()), any());

        // Not due again until a full interval after the latest due point.
        trigger.sweep(t0.plusSeconds(630));
        verify(policyRunner, times(1)).runInput(eq(binding.policy()), eq(binding.input()), any());
        trigger.sweep(t0.plusSeconds(660));
        verify(policyRunner, times(2)).runInput(eq(binding.policy()), eq(binding.input()), any());
    }

    @Test
    void doesNotFireBeforeTheNextScheduledTime() {
        PolicyBinding binding =
                scheduled("p1", new Schedule.Daily(LocalTime.of(3, 0))); // 03:00 UTC daily
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));

        Instant t0 = Instant.parse("2026-06-05T10:00:00Z");
        trigger.sweep(t0);
        trigger.sweep(t0.plusSeconds(60)); // next 03:00 is far away

        verify(policyRunner, never()).runInput(any(), any(), any());
    }

    @Test
    void firesWeeklyOnAChosenDay() {
        // 2026-06-05 is a Friday; the next Monday 09:00 is the soonest firing.
        PolicyBinding binding =
                scheduled("p1", new Schedule.Weekly(Set.of(DayOfWeek.MONDAY), LocalTime.of(9, 0)));
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));

        Instant friday = Instant.parse("2026-06-05T10:00:00Z");
        trigger.sweep(friday); // baseline
        trigger.sweep(Instant.parse("2026-06-08T09:00:00Z")); // Monday 09:00

        verify(policyRunner, times(1)).runInput(eq(binding.policy()), eq(binding.input()), any());
    }

    @Test
    void skipsInputsWithAnInvalidSchedule() {
        PolicyBinding binding = scheduledWithRawOptions("p1", Map.of()); // no schedule
        when(policyStore.findBindingsByTriggerType("schedule")).thenReturn(List.of(binding));

        trigger.sweep(Instant.parse("2026-06-05T10:00:00Z"));

        verify(policyRunner, never()).runInput(any(), any(), any());
    }

    @Test
    void validateRejectsMissingSchedule() {
        PolicyBinding binding = scheduledWithRawOptions("p1", Map.of());
        assertThrows(
                IllegalArgumentException.class,
                () -> trigger.validate(binding.policy(), binding.input()));
    }

    @Test
    void validateRejectsAnInvalidSchedule() {
        Map<String, Object> options =
                Map.of("schedule", Map.of("type", "every", "count", -5, "unit", "MINUTES"));
        PolicyBinding binding = scheduledWithRawOptions("p1", options);
        assertThrows(
                IllegalArgumentException.class,
                () -> trigger.validate(binding.policy(), binding.input()));
    }

    @Test
    void validateAcceptsAValidScheduleAndZone() {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("schedule", new Schedule.Daily(LocalTime.of(2, 0)));
        options.put("zone", "Europe/London");
        PolicyBinding binding = scheduledWithRawOptions("p1", options);
        trigger.validate(binding.policy(), binding.input());
    }

    private static PolicyBinding scheduled(String id, Schedule schedule) {
        return scheduledWithRawOptions(id, Map.of("schedule", schedule));
    }

    private static PolicyBinding scheduledWithRawOptions(String id, Map<String, Object> options) {
        PipelineInput input = new PipelineInput("s1", new TriggerConfig("schedule", options));
        Policy policy =
                new Policy(
                        id,
                        "nightly",
                        "owner",
                        true,
                        List.of(input),
                        List.of(new PipelineStep("/api/v1/misc/compress-pdf", Map.of())),
                        OutputSpec.inline());
        return new PolicyBinding(policy, input);
    }
}
