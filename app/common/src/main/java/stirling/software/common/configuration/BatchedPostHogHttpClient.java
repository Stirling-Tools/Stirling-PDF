package stirling.software.common.configuration;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import lombok.extern.slf4j.Slf4j;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Batched PostHog capture over the JDK HTTP client, replacing the shaded SDK jar.
 *
 * <p>Wire-compatible with the SDK it replaces: events are queued on the caller thread, flushed to
 * {@code POST {host}/batch} at 50 events or a 1-second deadline, and retried with the SDK's
 * 1.5s/4.5s/13.5s backoff (4 attempts, identical body so the server dedupes on event UUID). 4xx
 * responses drop the batch immediately; exhausted retries drop it without requeueing. {@link
 * #shutdown()} flushes what is queued, like the SDK's final send.
 */
@Slf4j
public class BatchedPostHogHttpClient implements PostHogCaptureClient {

    // Telemetry tolerates seconds of latency; flush at least this often.
    private static final Duration FLUSH_INTERVAL = Duration.ofSeconds(1);
    private static final int BATCH_SIZE = 50;
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(10);
    private static final long[] RETRY_BACKOFF_MS = {1_500, 4_500, 13_500};

    private static final ObjectMapper MAPPER = JsonMapper.builder().build();

    private final String apiKey;
    private final String batchUrl;
    private final HttpClient httpClient;
    private final long[] retryBackoffMs;
    private final BlockingQueue<JsonNode> queue = new LinkedBlockingQueue<>();
    private final Thread worker;
    private volatile boolean stopped;

    public BatchedPostHogHttpClient(String apiKey, String host) {
        this(apiKey, host, defaultClient(), RETRY_BACKOFF_MS);
    }

    BatchedPostHogHttpClient(
            String apiKey, String host, HttpClient httpClient, long[] retryBackoffMs) {
        this.apiKey = apiKey;
        this.retryBackoffMs = retryBackoffMs;
        String normalizedHost = host.endsWith("/") ? host.substring(0, host.length() - 1) : host;
        this.batchUrl = normalizedHost + "/batch";
        this.httpClient = httpClient;
        this.worker = new Thread(this::runWorker, "PostHog QueueManager thread");
        this.worker.setDaemon(true);
        this.worker.start();
    }

    private static HttpClient defaultClient() {
        return HttpClient.newBuilder()
                .connectTimeout(REQUEST_TIMEOUT)
                .followRedirects(HttpClient.Redirect.NORMAL)
                .version(HttpClient.Version.HTTP_1_1)
                .build();
    }

    @Override
    public void capture(String distinctId, String event, Map<String, Object> properties) {
        if (stopped) {
            throw new IllegalStateException("PostHog client is shut down");
        }
        queue.offer(toEventNode(distinctId, event, properties));
    }

    private static ObjectNode toEventNode(
            String distinctId, String event, Map<String, Object> properties) {
        ObjectNode node = MAPPER.createObjectNode();
        node.put("uuid", UUID.randomUUID().toString());
        node.put("timestamp", Instant.now().toString());
        node.put("distinct_id", distinctId);
        node.put("event", event);
        node.put("$lib", "posthog-java");
        try {
            node.set("properties", MAPPER.valueToTree(dropNulls(properties)));
        } catch (RuntimeException e) {
            // The previous SDK sent the event without properties when serialization failed.
            log.debug("Could not serialize properties for event {}", event, e);
        }
        return node;
    }

    // The SDK built events with org.json, which omits null-valued entries; Jackson would emit
    // them. docker_metrics legitimately carries nulls for unset env vars.
    private static Object dropNulls(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getValue() != null) {
                    copy.put(String.valueOf(entry.getKey()), dropNulls(entry.getValue()));
                }
            }
            return copy;
        }
        if (value instanceof Iterable<?> iterable) {
            List<Object> copy = new ArrayList<>();
            for (Object element : iterable) {
                copy.add(dropNulls(element));
            }
            return copy;
        }
        return value;
    }

    @Override
    public void shutdown() {
        stopped = true;
        // Wake a worker parked in take() so it can observe the stop flag and flush.
        worker.interrupt();
        try {
            worker.join();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void runWorker() {
        List<JsonNode> batch = new ArrayList<>();
        try {
            while (!stopped || !queue.isEmpty()) {
                JsonNode first = queue.poll(200, TimeUnit.MILLISECONDS);
                if (first == null) {
                    continue;
                }
                batch.add(first);
                long deadline = System.nanoTime() + FLUSH_INTERVAL.toNanos();
                while (batch.size() < BATCH_SIZE) {
                    long remaining = deadline - System.nanoTime();
                    if (remaining <= 0) {
                        break;
                    }
                    JsonNode next = queue.poll(remaining, TimeUnit.NANOSECONDS);
                    if (next == null) {
                        break;
                    }
                    batch.add(next);
                }
                sendBatch(batch);
                batch.clear();
            }
        } catch (InterruptedException e) {
            // shutdown() interrupts to wake the poll; flush whatever was collected. The
            // interrupt flag must be cleared first or the final send aborts immediately.
            Thread.interrupted();
            if (!batch.isEmpty()) {
                sendBatch(batch);
            }
            drainQueue();
            Thread.currentThread().interrupt();
        }
    }

    private void drainQueue() {
        List<JsonNode> remaining = new ArrayList<>();
        queue.drainTo(remaining);
        int from = 0;
        while (from < remaining.size()) {
            sendBatch(remaining.subList(from, Math.min(from + BATCH_SIZE, remaining.size())));
            from += BATCH_SIZE;
        }
    }

    private void sendBatch(List<JsonNode> batch) {
        if (batch.isEmpty()) {
            return;
        }
        String body = buildBody(batch);
        for (int attempt = 0; ; attempt++) {
            int status;
            try {
                HttpRequest request =
                        HttpRequest.newBuilder(URI.create(batchUrl))
                                .timeout(REQUEST_TIMEOUT)
                                .header("Content-Type", "application/json; charset=utf-8")
                                .POST(HttpRequest.BodyPublishers.ofString(body))
                                .build();
                status =
                        httpClient
                                .send(request, HttpResponse.BodyHandlers.discarding())
                                .statusCode();
            } catch (IOException e) {
                if (!backoff(attempt)) {
                    log.warn(
                            "Error sending metrics, Likely caused by no internet connection. Non Blocking");
                    return;
                }
                continue;
            } catch (InterruptedException e) {
                // Clear the flag so the backoff sleep below can actually run.
                Thread.interrupted();
                if (!backoff(attempt)) {
                    Thread.currentThread().interrupt();
                    return;
                }
                continue;
            }
            if (status >= 200 && status < 300) {
                return;
            }
            if (status >= 400 && status < 500) {
                log.warn(
                        "PostHog rejected batch with status {}, dropping {} events",
                        status,
                        batch.size());
                return;
            }
            if (!backoff(attempt)) {
                log.warn(
                        "Error sending metrics, Likely caused by no internet connection. Non Blocking");
                return;
            }
        }
    }

    /** Sleeps the retry backoff for this attempt; false when all attempts are spent. */
    private boolean backoff(int attempt) {
        if (attempt >= retryBackoffMs.length) {
            return false;
        }
        try {
            Thread.sleep(retryBackoffMs[attempt]);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private String buildBody(List<JsonNode> batch) {
        ObjectNode root = MAPPER.createObjectNode();
        root.put("api_key", apiKey);
        ArrayNode events = root.putArray("batch");
        batch.forEach(events::add);
        return MAPPER.writeValueAsString(root);
    }
}
