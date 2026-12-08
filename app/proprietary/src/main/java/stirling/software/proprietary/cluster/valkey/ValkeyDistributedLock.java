package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import io.lettuce.core.SetArgs;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.DistributedLock;

/**
 * Valkey-backed {@link DistributedLock}; single-key throughout, so cluster-safe. NOT Redlock: a
 * failover can grant the same lock twice, so treat {@code renew() == false} as lost and abort.
 */
@RequiredArgsConstructor
@Slf4j
public class ValkeyDistributedLock implements DistributedLock {

    private static final String PREFIX = "stirling:lock:";

    private static final ValkeyScript RELEASE_SCRIPT =
            ValkeyScript.of(
                    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end");

    private static final ValkeyScript RENEW_SCRIPT =
            ValkeyScript.of(
                    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end");

    private final ValkeyTemplate template;

    @Override
    public Optional<LockHandle> tryAcquire(String lockKey, Duration leaseTime) {
        String key = PREFIX + lockKey;
        String value = UUID.randomUUID().toString();
        String ok =
                template.execute(
                        c -> c.set(key, value, SetArgs.Builder.nx().px(leaseTime.toMillis())));
        if ("OK".equals(ok)) {
            return Optional.of(new ValkeyHandle(template, key, value));
        }
        return Optional.empty();
    }

    private static final class ValkeyHandle implements LockHandle {
        private final ValkeyTemplate template;
        private final String key;
        private final String value;
        private boolean released;

        ValkeyHandle(ValkeyTemplate template, String key, String value) {
            this.template = template;
            this.key = key;
            this.value = value;
        }

        @Override
        public synchronized void release() {
            if (released) {
                return;
            }
            released = true;
            // Swallow: release() runs from close(), so throwing would mask the body's exception.
            // The lease TTL-expires anyway.
            try {
                template.executeScript(RELEASE_SCRIPT, List.of(key), value);
            } catch (RuntimeException ex) {
                log.warn(
                        "Lock release failed for {} (lease will TTL-expire): {}",
                        key,
                        ex.getMessage());
            }
        }

        @Override
        public synchronized boolean renew(Duration leaseTime) {
            if (released) {
                return false;
            }
            try {
                Long result =
                        template.executeScript(
                                RENEW_SCRIPT,
                                List.of(key),
                                value,
                                Long.toString(leaseTime.toMillis()));
                return result != null && result == 1L;
            } catch (RuntimeException ex) {
                log.warn(
                        "Lock renew failed for {} (treated as lost lease): {}",
                        key,
                        ex.getMessage());
                return false;
            }
        }
    }
}
