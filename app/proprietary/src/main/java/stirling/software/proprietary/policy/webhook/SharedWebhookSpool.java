package stirling.software.proprietary.policy.webhook;

import java.io.IOException;
import java.io.InputStream;
import java.util.List;

/**
 * Webhook deliveries every node can process, so one survives the node that received it. The bean
 * exists only in a cluster; a single node spools to its own disk through {@link WebhookSpool}.
 */
public interface SharedWebhookSpool {

    /**
     * {@code name} is unique, as made by {@link WebhookSpool#spoolName}; {@code storedAt} is epoch
     * milliseconds.
     */
    record Delivery(String name, String fileId, long size, long storedAt) {}

    Delivery store(String webhookId, String filename, byte[] content) throws IOException;

    List<Delivery> list(String webhookId) throws IOException;

    InputStream open(Delivery delivery) throws IOException;

    void remove(String webhookId, Delivery delivery);
}
