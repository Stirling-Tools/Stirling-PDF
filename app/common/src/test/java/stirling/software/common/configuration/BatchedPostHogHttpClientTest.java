package stirling.software.common.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.sun.net.httpserver.HttpServer;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class BatchedPostHogHttpClientTest {

    private static final JsonMapper MAPPER = JsonMapper.builder().build();
    private static final long[] NO_BACKOFF = {1, 1, 1};

    private HttpServer server;
    private String host;
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    private final List<String> paths = new CopyOnWriteArrayList<>();
    private final AtomicInteger responses = new AtomicInteger();
    private volatile int[] statusPlan = {200};

    @BeforeEach
    void setUp() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/batch",
                exchange -> {
                    paths.add(exchange.getRequestURI().getPath());
                    bodies.add(
                            new String(
                                    exchange.getRequestBody().readAllBytes(),
                                    StandardCharsets.UTF_8));
                    int index = Math.min(responses.getAndIncrement(), statusPlan.length - 1);
                    byte[] response = "{}".getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(statusPlan[index], response.length);
                    try (OutputStream out = exchange.getResponseBody()) {
                        out.write(response);
                    }
                });
        server.start();
        host = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @AfterEach
    void tearDown() {
        server.stop(0);
    }

    private BatchedPostHogHttpClient newClient() {
        HttpClient httpClient =
                HttpClient.newBuilder()
                        .connectTimeout(Duration.ofSeconds(5))
                        .version(HttpClient.Version.HTTP_1_1)
                        .build();
        return new BatchedPostHogHttpClient("phc_test_key", host, httpClient, NO_BACKOFF);
    }

    @Test
    void sendsSdkCompatibleBatchPayloadOnShutdownFlush() {
        BatchedPostHogHttpClient client = newClient();
        Map<String, Object> properties = new java.util.LinkedHashMap<>();
        properties.put("operations", List.of("merge-pdfs"));
        properties.put("fileCount", 2);
        properties.put("unsetEnv", null);
        Map<String, Object> nested = new java.util.LinkedHashMap<>();
        nested.put("inner", "value");
        nested.put("alsoUnset", null);
        properties.put("nested", nested);
        client.capture("install-uuid", "pipeline_api_event", properties);
        client.shutdown();

        assertThat(bodies).hasSize(1);
        assertThat(paths).containsExactly("/batch");
        JsonNode root = MAPPER.readTree(bodies.get(0));
        assertThat(root.get("api_key").asString()).isEqualTo("phc_test_key");
        JsonNode event = root.get("batch").get(0);
        assertThat(event.get("distinct_id").asString()).isEqualTo("install-uuid");
        assertThat(event.get("event").asString()).isEqualTo("pipeline_api_event");
        assertThat(event.get("$lib").asString()).isEqualTo("posthog-java");
        assertThat(event.get("uuid").asString()).isNotBlank();
        assertThat(event.get("timestamp").asString()).isNotBlank();
        JsonNode sentProperties = event.get("properties");
        assertThat(sentProperties.get("operations").get(0).asString()).isEqualTo("merge-pdfs");
        assertThat(sentProperties.get("fileCount").asInt()).isEqualTo(2);
        // org.json (the SDK) dropped null-valued entries; the hand-roll must too.
        assertThat(sentProperties.has("unsetEnv")).isFalse();
        assertThat(sentProperties.get("nested").has("alsoUnset")).isFalse();
        assertThat(sentProperties.get("nested").get("inner").asString()).isEqualTo("value");
    }

    @Test
    void flushesAtFiftyEventsWithoutWaitingForTheDeadline() throws InterruptedException {
        BatchedPostHogHttpClient client = newClient();
        for (int i = 0; i < 50; i++) {
            client.capture("install-uuid", "bulk_event", Map.of("n", i));
        }
        awaitBodies(1);
        JsonNode root = MAPPER.readTree(bodies.get(0));
        assertThat(root.get("batch").size()).isEqualTo(50);
        client.shutdown();
    }

    @Test
    void retriesServerErrorsWithIdenticalBodyThenSucceeds() throws InterruptedException {
        statusPlan = new int[] {500, 500, 200};
        BatchedPostHogHttpClient client = newClient();
        client.capture("install-uuid", "retry_event", Map.of("k", "v"));
        awaitBodies(3);
        assertThat(bodies.get(1)).isEqualTo(bodies.get(0));
        assertThat(bodies.get(2)).isEqualTo(bodies.get(0));
        client.shutdown();
    }

    @Test
    void dropsBatchOnClientErrorWithoutRetrying() throws InterruptedException {
        statusPlan = new int[] {400};
        BatchedPostHogHttpClient client = newClient();
        client.capture("install-uuid", "rejected_event", Map.of("k", "v"));
        awaitBodies(1);
        client.capture("install-uuid", "next_event", Map.of("k", "v2"));
        client.shutdown();
        assertThat(bodies).hasSize(2);
    }

    @Test
    void captureAfterShutdownThrows() {
        BatchedPostHogHttpClient client = newClient();
        client.shutdown();
        assertThatThrownBy(() -> client.capture("install-uuid", "late_event", Map.of()))
                .isInstanceOf(IllegalStateException.class);
    }

    private void awaitBodies(int expected) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        while (bodies.size() < expected && System.nanoTime() < deadline) {
            Thread.sleep(25);
        }
        assertThat(bodies).hasSize(expected);
    }
}
