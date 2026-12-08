package stirling.software.proprietary.cluster.valkey;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;

import org.apache.commons.pool2.impl.GenericObjectPool;
import org.apache.commons.pool2.impl.GenericObjectPoolConfig;

import io.lettuce.core.AbstractRedisClient;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisException;
import io.lettuce.core.RedisNoScriptException;
import io.lettuce.core.ScanArgs;
import io.lettuce.core.ScanIterator;
import io.lettuce.core.ScriptOutputType;
import io.lettuce.core.api.StatefulConnection;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.cluster.RedisClusterClient;
import io.lettuce.core.cluster.api.StatefulRedisClusterConnection;
import io.lettuce.core.cluster.api.sync.RedisClusterCommands;
import io.lettuce.core.codec.StringCodec;
import io.lettuce.core.support.ConnectionPoolSupport;

import lombok.extern.slf4j.Slf4j;

/**
 * Owns the Lettuce client and one shared, multiplexed String connection (what Spring's {@code
 * shareNativeConnection} did). With pooling on, that shared connection is borrowed from the pool.
 */
@Slf4j
public final class ValkeyTemplate implements AutoCloseable {

    private final AbstractRedisClient client;
    private final GenericObjectPool<StatefulConnection<String, String>> pool;
    private final Object lock = new Object();
    private volatile Shared shared;
    private boolean closed;

    private record Shared(
            StatefulConnection<String, String> connection,
            RedisClusterCommands<String, String> commands) {}

    /** {@code poolConfig} null = no pool; the shared connection is opened directly. */
    public ValkeyTemplate(
            AbstractRedisClient client,
            GenericObjectPoolConfig<StatefulConnection<String, String>> poolConfig) {
        if (!(client instanceof RedisClient) && !(client instanceof RedisClusterClient)) {
            throw new IllegalArgumentException(
                    "Unsupported Lettuce client " + client.getClass().getName());
        }
        this.client = client;
        // wrapConnections=false: the shared connection goes back via returnObject, as in Spring.
        this.pool =
                poolConfig == null
                        ? null
                        : ConnectionPoolSupport.createGenericObjectPool(
                                this::connect, poolConfig, false);
    }

    public AbstractRedisClient nativeClient() {
        return client;
    }

    /** Cluster rejects multi-key scripts whose keys hash to different slots. */
    public boolean isClusterAware() {
        return client instanceof RedisClusterClient;
    }

    public <T> T execute(Function<RedisClusterCommands<String, String>, T> action) {
        return action.apply(shared().commands());
    }

    /** EVALSHA with an EVAL fallback on NOSCRIPT; integer reply. */
    public Long executeScript(ValkeyScript script, List<String> keys, String... args) {
        String[] keyArray = keys.toArray(String[]::new);
        return execute(
                c -> {
                    try {
                        return c.<Long>evalsha(
                                script.sha1(), ScriptOutputType.INTEGER, keyArray, args);
                    } catch (RedisNoScriptException ex) {
                        return c.<Long>eval(script.lua(), ScriptOutputType.INTEGER, keyArray, args);
                    }
                });
    }

    /** SCAN, never KEYS. On cluster Lettuce walks every master. */
    public List<String> scanKeys(String pattern, long count) {
        return execute(
                c -> {
                    List<String> keys = new ArrayList<>();
                    ScanIterator<String> it =
                            ScanIterator.scan(c, ScanArgs.Builder.matches(pattern).limit(count));
                    while (it.hasNext()) {
                        keys.add(it.next());
                    }
                    return keys;
                });
    }

    private Shared shared() {
        Shared s = shared;
        if (s != null) {
            return s;
        }
        synchronized (lock) {
            if (closed) {
                throw new IllegalStateException("Valkey connection is closed");
            }
            if (shared == null) {
                // A failed open is not cached, so the next call retries (boot probe relies on it).
                StatefulConnection<String, String> conn = pool == null ? connect() : borrow();
                shared = new Shared(conn, commandsOf(conn));
            }
            return shared;
        }
    }

    private StatefulConnection<String, String> borrow() {
        try {
            return pool.borrowObject();
        } catch (RuntimeException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new RedisException("Could not borrow a Valkey connection from the pool", ex);
        }
    }

    private StatefulConnection<String, String> connect() {
        if (client instanceof RedisClusterClient cluster) {
            return cluster.connect(StringCodec.UTF8);
        }
        return ((RedisClient) client).connect(StringCodec.UTF8);
    }

    @SuppressWarnings("unchecked")
    private static RedisClusterCommands<String, String> commandsOf(
            StatefulConnection<String, String> conn) {
        if (conn instanceof StatefulRedisClusterConnection<?, ?> cluster) {
            return ((StatefulRedisClusterConnection<String, String>) cluster).sync();
        }
        return ((StatefulRedisConnection<String, String>) conn).sync();
    }

    @Override
    public void close() {
        synchronized (lock) {
            if (closed) {
                return;
            }
            closed = true;
            Shared s = shared;
            shared = null;
            try {
                if (s != null) {
                    if (pool != null) {
                        pool.returnObject(s.connection());
                    } else {
                        s.connection().close();
                    }
                }
                if (pool != null) {
                    pool.close();
                }
            } catch (RuntimeException ex) {
                log.debug("Valkey connection close failed: {}", ex.getMessage());
            } finally {
                // Spring's defaults: no quiet period, 100ms shutdown timeout.
                client.shutdown(Duration.ZERO, Duration.ofMillis(100));
            }
        }
    }
}
