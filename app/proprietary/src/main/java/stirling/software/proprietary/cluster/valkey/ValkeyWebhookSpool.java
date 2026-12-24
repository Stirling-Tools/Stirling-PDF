package stirling.software.proprietary.cluster.valkey;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.util.List;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.FileStore;
import stirling.software.proprietary.policy.webhook.SharedWebhookSpool;
import stirling.software.proprietary.policy.webhook.WebhookIds;
import stirling.software.proprietary.policy.webhook.WebhookSpool;

import tools.jackson.databind.ObjectMapper;

/** Contents go to the shared file store; one hash per webhook lists its waiting deliveries. */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnValkeyBackplane
public class ValkeyWebhookSpool implements SharedWebhookSpool {

    private static final String PREFIX = "stirling:webhook:";
    // Every key needs an expiry. Each delivery restarts it, so only an abandoned webhook expires.
    private static final Duration RETENTION = Duration.ofDays(30);

    private static final RedisScript<Long> ADD =
            new DefaultRedisScript<>(
                    "redis.call('HSET', KEYS[1], ARGV[1], ARGV[2]);"
                            + " return redis.call('PEXPIRE', KEYS[1], ARGV[3])",
                    Long.class);

    private final StringRedisTemplate template;
    private final FileStore fileStore;
    private final ObjectMapper mapper;

    @Override
    public Delivery store(String webhookId, String filename, byte[] content) throws IOException {
        String key = key(webhookId);
        String name = WebhookSpool.spoolName(filename);
        String fileId = fileStore.store(new ByteArrayInputStream(content), name).fileId();
        Delivery delivery = new Delivery(name, fileId, content.length);
        try {
            template.execute(
                    ADD,
                    List.of(key),
                    name,
                    mapper.writeValueAsString(delivery),
                    Long.toString(RETENTION.toMillis()));
        } catch (RuntimeException e) {
            dropUnrecorded(key, delivery);
            throw new IOException("Could not record the delivery", e);
        }
        return delivery;
    }

    @Override
    public List<Delivery> list(String webhookId) throws IOException {
        try {
            return template.opsForHash().values(key(webhookId)).stream()
                    .map(json -> mapper.readValue(json.toString(), Delivery.class))
                    .toList();
        } catch (RuntimeException e) {
            // Checked, so the sweep reads it as "could not list" and not as "nothing waiting".
            throw new IOException("Could not list webhook deliveries", e);
        }
    }

    @Override
    public InputStream open(Delivery delivery) throws IOException {
        return fileStore.retrieve(delivery.fileId());
    }

    @Override
    public void remove(String webhookId, Delivery delivery) {
        // Entry last: if the file could not be deleted, a later sweep finds it and tries again.
        if (fileStore.delete(delivery.fileId())) {
            template.opsForHash().delete(key(webhookId), delivery.name());
        }
    }

    /** The write may have landed without a reply, so the file goes only once the entry is gone. */
    private void dropUnrecorded(String key, Delivery delivery) {
        try {
            template.opsForHash().delete(key, delivery.name());
            fileStore.delete(delivery.fileId());
        } catch (RuntimeException e) {
            log.warn("Webhook delivery {} may still be queued", delivery.name(), e);
        }
    }

    private static String key(String webhookId) {
        if (!WebhookIds.isValidId(webhookId)) {
            throw new IllegalArgumentException("invalid webhookId");
        }
        return PREFIX + webhookId;
    }
}
