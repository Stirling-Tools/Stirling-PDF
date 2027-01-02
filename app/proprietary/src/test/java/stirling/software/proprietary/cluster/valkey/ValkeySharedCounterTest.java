package stirling.software.proprietary.cluster.valkey;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;

class ValkeySharedCounterTest {

    private final StringRedisTemplate template = mock(StringRedisTemplate.class);
    private final ValkeySharedCounter counter = new ValkeySharedCounter(template);

    @Test
    void afterAFailureTheNextCallsDoNotWaitForValkey() {
        when(template.opsForValue()).thenThrow(new RedisConnectionFailureException("down"));

        assertTrue(counter.get("login:alice").isEmpty());
        assertTrue(counter.get("login:alice").isEmpty());
        verify(template, times(1)).opsForValue();
    }

    @Test
    void anOverlongNameIsNotStored() {
        assertTrue(counter.increment("a".repeat(301), Duration.ofMinutes(1)).isEmpty());
        assertTrue(counter.get("a".repeat(301)).isEmpty());
        verifyNoInteractions(template);
    }
}
