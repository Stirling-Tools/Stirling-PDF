package stirling.software.proprietary.policy.webhook;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.FileStore;
import stirling.software.proprietary.cluster.valkey.ConditionalOnValkeyBackplane;

import tools.jackson.databind.ObjectMapper;

/**
 * Webhook deliveries of a cluster, which any node can process. Contents go to the shared file
 * store; one Valkey hash per webhook lists what is waiting.
 */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnValkeyBackplane
public class SharedWebhookSpool {

    private static final String PREFIX = "stirling:webhook:";
    private static final Duration RETENTION = Duration.ofDays(2);
    // Longer than RETENTION, so the files are deleted before their list is gone.
    private static final Duration LIST_EXPIRY = Duration.ofDays(3);

    private final StringRedisTemplate template;
    private final FileStore fileStore;
    private final ObjectMapper mapper;

    /** {@code name} is unique; {@code storedAt} is epoch milliseconds. */
    public record Delivery(String name, String fileId, long size, long storedAt) {}

    public Delivery store(String webhookId, String filename, byte[] content) throws IOException {
        String name = WebhookSpool.spoolName(filename);
        String fileId = fileStore.store(new ByteArrayInputStream(content), name).fileId();
        Delivery delivery = new Delivery(name, fileId, content.length, System.currentTimeMillis());
        try {
            String key = PREFIX + webhookId;
            template.opsForHash().put(key, name, mapper.writeValueAsString(delivery));
            template.expire(key, LIST_EXPIRY);
        } catch (RuntimeException e) {
            fileStore.delete(fileId);
            throw new IOException("Could not record the delivery", e);
        }
        return delivery;
    }

    public List<Delivery> list(String webhookId) {
        long oldest = System.currentTimeMillis() - RETENTION.toMillis();
        List<Delivery> waiting = new ArrayList<>();
        for (Object json : template.opsForHash().values(PREFIX + webhookId)) {
            Delivery delivery = mapper.readValue(json.toString(), Delivery.class);
            if (delivery.storedAt() < oldest) {
                remove(webhookId, delivery);
            } else {
                waiting.add(delivery);
            }
        }
        return waiting;
    }

    public InputStream open(Delivery delivery) throws IOException {
        return fileStore.retrieve(delivery.fileId());
    }

    /** A delivery whose file could not be deleted stays listed until it expires. */
    public void remove(String webhookId, Delivery delivery) {
        try {
            if (fileStore.delete(delivery.fileId())) {
                template.opsForHash().delete(PREFIX + webhookId, delivery.name());
            }
        } catch (RuntimeException e) {
            log.warn("Could not remove webhook delivery {}: {}", delivery.name(), e.getMessage());
        }
    }
}
