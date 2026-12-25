package stirling.software.proprietary.policy.source;

import java.util.List;
import java.util.Optional;

import stirling.software.proprietary.policy.webhook.WebhookConfig;

/** Stores {@link Source} definitions (persisted, reusable input connections). */
public interface SourceStore {

    String WEBHOOK_TYPE = "webhook";

    /** Whether {@code source} is the webhook source for this webhook id. */
    static boolean isWebhook(Source source, String webhookId) {
        Object configured = source.options().get(WebhookConfig.WEBHOOK_ID_OPTION);
        return WEBHOOK_TYPE.equals(source.type())
                && configured != null
                && configured.toString().equals(webhookId);
    }

    /** Create or update; a blank/absent id is assigned. Returns the stored source. */
    Source save(Source source);

    Optional<Source> get(String id);

    List<Source> all();

    /** Sources owned by the given team, loaded scoped rather than fetched globally. */
    List<Source> findByTeam(Long teamId);

    /** The webhook source that receives deliveries for this webhook id. */
    Optional<Source> findByWebhookId(String webhookId);

    /** Returns whether the source existed. */
    boolean delete(String id);
}
