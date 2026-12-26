package stirling.software.proprietary.cluster.valkey;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;

class ValkeySharedCounterTest {

    @Test
    void afterAFailureTheNextCallsDoNotWaitForValkey() {
        StringRedisTemplate template = mock(StringRedisTemplate.class);
        when(template.opsForValue()).thenThrow(new RedisConnectionFailureException("down"));
        ValkeySharedCounter counter = new ValkeySharedCounter(template);

        for (int i = 0; i < 5; i++) {
            assertThrows(RuntimeException.class, () -> counter.get("login:alice"));
        }
        verify(template, times(1)).opsForValue();
    }
}
