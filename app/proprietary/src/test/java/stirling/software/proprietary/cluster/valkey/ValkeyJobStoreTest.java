package stirling.software.proprietary.cluster.valkey;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import io.lettuce.core.cluster.api.sync.RedisClusterCommands;

import stirling.software.common.cluster.JobStoreEntry;
import stirling.software.common.cluster.JobStoreEntry.JobState;

class ValkeyJobStoreTest {

    private static final String INDEX_KEY = "stirling:file2job:file-a";
    private static final String JOB_KEY = "stirling:job:job-1";

    private static JobStoreEntry entry() {
        return new JobStoreEntry(
                "job-1",
                JobState.COMPLETE,
                "node-1",
                Instant.EPOCH,
                Instant.EPOCH,
                null,
                List.of("file-a"),
                Map.of());
    }

    @Test
    @DisplayName("a non-positive TTL removes the index row through the ownership guard, not DEL")
    void expiredOnWriteUsesTheValueGuardedDelete() {
        ValkeyTemplate template = mock(ValkeyTemplate.class);
        @SuppressWarnings("unchecked")
        RedisClusterCommands<String, String> commands = mock(RedisClusterCommands.class);
        when(template.execute(any()))
                .thenAnswer(
                        inv ->
                                inv.<Function<RedisClusterCommands<String, String>, Object>>
                                                getArgument(0)
                                        .apply(commands));

        // stirling.jobResultExpiryMinutes=0 reaches put() with an already-expired entry.
        new ValkeyJobStore(template).put(entry(), Duration.ZERO);

        ArgumentCaptor<ValkeyScript> script = ArgumentCaptor.forClass(ValkeyScript.class);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<String>> keys = ArgumentCaptor.forClass(List.class);
        ArgumentCaptor<String> args = ArgumentCaptor.forClass(String.class);
        verify(template).executeScript(script.capture(), keys.capture(), args.capture());

        assertEquals(List.of(INDEX_KEY), keys.getValue());
        assertEquals("job-1", args.getValue());
        assertTrue(
                script.getValue().lua().contains("get"),
                "the index row must be removed only while this job still owns it");
        // An unguarded DEL here would drop an index row a newer job already claimed.
        verify(commands, never()).del(INDEX_KEY);
        verify(commands).del("stirling:job:job-1");
    }
}
