package stirling.software.proprietary.cluster.valkey;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.test.util.ReflectionTestUtils;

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

    @Test
    void afterThePauseOnlyOneCallTriesValkey() throws Exception {
        StringRedisTemplate template = mock(StringRedisTemplate.class);
        when(template.opsForValue()).thenThrow(new RedisConnectionFailureException("down"));
        ValkeySharedCounter counter = new ValkeySharedCounter(template);
        assertThrows(RuntimeException.class, () -> counter.get("login:alice"));
        endPause(counter);
        CountDownLatch asked = new CountDownLatch(1);
        CountDownLatch answer = new CountDownLatch(1);
        doAnswer(
                        call -> {
                            asked.countDown();
                            answer.await(10, TimeUnit.SECONDS);
                            return mock(ValueOperations.class);
                        })
                .when(template)
                .opsForValue();

        try (var other = Executors.newSingleThreadExecutor()) {
            Future<Long> first = other.submit(() -> counter.get("login:alice"));
            assertTrue(asked.await(10, TimeUnit.SECONDS));
            assertThrows(IllegalStateException.class, () -> counter.get("login:alice"));

            answer.countDown();
            assertEquals(0, first.get(10, TimeUnit.SECONDS));
        }
        assertEquals(0, counter.get("login:alice"));
    }

    private static void endPause(ValkeySharedCounter counter) {
        @SuppressWarnings("unchecked")
        var retryAt = (AtomicReference<Long>) ReflectionTestUtils.getField(counter, "retryAt");
        retryAt.set(System.nanoTime());
    }
}
