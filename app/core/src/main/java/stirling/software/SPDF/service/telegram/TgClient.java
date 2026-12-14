package stirling.software.SPDF.service.telegram;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Minimal JDK-HttpClient Telegram Bot API transport replacing telegrambots + telegrambots-meta.
 * Wire behaviour mirrors 6.9.7.1 sources: DefaultBotSession (polling) and DefaultAbsSender
 * (execute/sendDocument). Only the Bot API surface {@code TelegramPipelineBot} uses is implemented.
 */
public final class TgClient implements AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(TgClient.class);

    // --- Types (only the fields Stirling's TelegramPipelineBot reads) ---

    public record Chat(long id, String type) {}

    public record Document(
            String fileId, String fileUniqueId, String fileName, String mimeType, long fileSize) {}

    public record TgMessage(
            long messageId,
            Chat chat,
            Long fromId,
            Long senderChatId,
            String text,
            Document document) {}

    /** message / channel_post only; other update kinds collapse to nulls. */
    public record TgUpdate(int updateId, TgMessage message, TgMessage channelPost) {
        public TgMessage effectiveMessage() {
            return message != null ? message : channelPost;
        }
    }

    public record TgFile(String fileId, String fileUniqueId, String filePath, long fileSize) {}

    /** Telegram envelope ok=false. Carries error_code/description/parameters.retry_after. */
    public static final class TgApiException extends IOException {
        public final int errorCode;
        public final String description;
        public final Long retryAfterSec;

        TgApiException(int errorCode, String description, Long retryAfterSec) {
            super("Telegram API error " + errorCode + ": " + description);
            this.errorCode = errorCode;
            this.description = description;
            this.retryAfterSec = retryAfterSec;
        }
    }

    /** HTTP >= 500 on getUpdates (upstream: log, wait 500ms, treat as empty). */
    public static final class TgHttpException extends IOException {
        public final int status;

        TgHttpException(int status, String body) {
            super("Telegram HTTP " + status + ": " + body);
            this.status = status;
        }
    }

    @FunctionalInterface
    public interface UpdateHandler {
        void onUpdates(List<TgUpdate> updates);
    }

    // --- ExponentialBackOff: faithful copy of upstream defaults ---
    // initial 500ms, multiplier 1.5, jitter +/-50%, maxInterval 900s,
    // maxElapsed 3600s (after which nextBackOffMillis() returns 3600000 itself).

    static final class ExponentialBackOff {
        private static final int INITIAL_MS = 500;
        private static final double RANDOMIZATION_FACTOR = 0.5;
        private static final double MULTIPLIER = 1.5;
        private static final int MAX_INTERVAL_MS = 900_000;
        private static final long MAX_ELAPSED_MS = 3_600_000;

        private int currentIntervalMillis = INITIAL_MS;
        private long startNanos = System.nanoTime();

        void reset() {
            currentIntervalMillis = INITIAL_MS;
            startNanos = System.nanoTime();
        }

        long nextBackOffMillis() {
            if ((System.nanoTime() - startNanos) / 1_000_000 > MAX_ELAPSED_MS) {
                return MAX_ELAPSED_MS;
            }
            double delta = RANDOMIZATION_FACTOR * currentIntervalMillis;
            long randomized =
                    (long)
                            (currentIntervalMillis
                                    - delta
                                    + ThreadLocalRandom.current().nextDouble() * (2 * delta + 1));
            currentIntervalMillis =
                    currentIntervalMillis >= MAX_INTERVAL_MS / MULTIPLIER
                            ? MAX_INTERVAL_MS
                            : (int) (currentIntervalMillis * MULTIPLIER);
            return randomized;
        }
    }

    // --- Client ---

    public static final String DEFAULT_BASE_URL = "https://api.telegram.org/bot";
    public static final String DEFAULT_FILE_BASE_URL = "https://api.telegram.org/file/bot";

    private final String baseUrl; // .../bot   (token + "/" + method appended)
    private final String fileBaseUrl; // .../file/bot (token + "/" + file_path appended)
    private final String token;
    private final int pollTimeoutSec;
    private final int pollLimit;
    private final List<String> allowedUpdates; // null = omit field (upstream/Stirling default)
    private final Duration requestTimeout;

    private final HttpClient http;
    private final ObjectMapper mapper = JsonMapper.builder().build();

    private int lastReceivedUpdate = 0; // upstream DefaultBotSession initial value
    private final ExponentialBackOff backOff = new ExponentialBackOff();

    private volatile boolean running;
    private Thread pollThread;
    public volatile int handlerErrors;

    public TgClient(String token) {
        this(DEFAULT_BASE_URL, DEFAULT_FILE_BASE_URL, token, 50, 100, null, Duration.ofSeconds(75));
    }

    public TgClient(
            String baseUrl,
            String fileBaseUrl,
            String token,
            int pollTimeoutSec,
            int pollLimit,
            List<String> allowedUpdates,
            Duration requestTimeout) {
        this.baseUrl = stripTrailingSlash(Objects.requireNonNull(baseUrl));
        this.fileBaseUrl = stripTrailingSlash(Objects.requireNonNull(fileBaseUrl));
        this.token = Objects.requireNonNull(token);
        this.pollTimeoutSec = pollTimeoutSec;
        this.pollLimit = pollLimit;
        this.allowedUpdates = allowedUpdates;
        this.requestTimeout = requestTimeout;
        // Upstream: 75s connect/socket timeouts; poll timeout 50s. Keep request
        // timeout >= poll timeout in production config (prototype keeps them separate).
        this.http =
                HttpClient.newBuilder()
                        .connectTimeout(Duration.ofSeconds(75))
                        .followRedirects(HttpClient.Redirect.NORMAL)
                        .build();
    }

    private static String stripTrailingSlash(String s) {
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
    }

    private URI apiUri(String method) {
        // Auth is the token in the URL path segment; there is no Authorization header.
        // Upstream ApiConstants.BASE_URL="https://api.telegram.org/bot" and the token
        // is concatenated directly (…/bot<token>/<method>), no slash after "bot".
        return URI.create(baseUrl + token + "/" + method);
    }

    // --- getUpdates ---

    /**
     * One long-poll round. Advances the offset exactly like DefaultBotSession: dedupe {@code
     * update_id < lastReceivedUpdate}, then last = max id seen, BEFORE any handler runs (next call
     * sends offset = last + 1). Intentional deviation: upstream resets last to 0 when a whole batch
     * is filtered out (orElse(0)); here last never moves backwards.
     */
    public List<TgUpdate> pollOnce() throws IOException, InterruptedException {
        ObjectNode body = mapper.createObjectNode();
        body.put("offset", lastReceivedUpdate + 1);
        body.put("limit", pollLimit);
        body.put("timeout", pollTimeoutSec);
        if (allowedUpdates != null) {
            var arr = body.putArray("allowed_updates");
            allowedUpdates.forEach(arr::add);
        }
        JsonNode result = postJson("getupdates", body, true);
        backOff.reset(); // upstream resets only on a <500, parseable success

        List<TgUpdate> updates = new ArrayList<>();
        if (result != null && result.isArray()) {
            for (JsonNode u : result) {
                TgUpdate update = parseUpdate(u);
                if (update.updateId() < lastReceivedUpdate) {
                    continue; // upstream removeIf(x -> x.getUpdateId() < lastReceivedUpdate)
                }
                updates.add(update);
            }
        }
        if (!updates.isEmpty()) {
            lastReceivedUpdate =
                    updates.stream().mapToInt(TgUpdate::updateId).max().orElse(lastReceivedUpdate);
        }
        return updates;
    }

    /**
     * Poll loop with DefaultBotSession.ReaderThread timing: empty -> wait 500ms; HTTP>=500 -> wait
     * 500ms; TgApiException / socket-timeout -> wait 500ms (upstream catches inside and returns
     * empty, so the exponential backoff is NOT advanced); other IOException -> exponential backoff
     * wait. Handler exceptions are logged-and-dropped (updates already confirmed by the offset
     * advance), as upstream.
     */
    public synchronized void startPolling(UpdateHandler handler) {
        if (running) throw new IllegalStateException("already polling");
        running = true;
        pollThread =
                new Thread(
                        () -> {
                            while (running) {
                                try {
                                    List<TgUpdate> updates = pollOnce();
                                    if (updates.isEmpty()) {
                                        sleepInterruptibly(500);
                                    } else {
                                        try {
                                            handler.onUpdates(updates);
                                        } catch (RuntimeException e) {
                                            handlerErrors++;
                                            log.warn("tg handler error (updates dropped)", e);
                                        }
                                    }
                                } catch (TgHttpException e) {
                                    sleepInterruptibly(500);
                                } catch (TgApiException e) {
                                    // Includes 429: upstream ignores parameters.retry_after
                                    // entirely.
                                    log.warn("tg poll api error: {}", e.getMessage());
                                    sleepInterruptibly(500);
                                } catch (java.net.http.HttpTimeoutException e) {
                                    sleepInterruptibly(500);
                                } catch (InterruptedException e) {
                                    break;
                                } catch (IOException e) {
                                    if (!sleepInterruptibly(backOff.nextBackOffMillis())) break;
                                }
                            }
                        },
                        "tg-poller");
        pollThread.setDaemon(true);
        pollThread.start();
    }

    public synchronized void stopPolling() {
        running = false;
        if (pollThread != null) {
            pollThread.interrupt();
            pollThread = null;
        }
    }

    private boolean sleepInterruptibly(long millis) {
        try {
            Thread.sleep(millis);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    // --- sendMessage / getFile (generic JSON path, as DefaultAbsSender.sendMethodRequest) ---

    public TgMessage sendMessage(long chatId, String text)
            throws IOException, InterruptedException {
        ObjectNode body = mapper.createObjectNode();
        body.put("chat_id", chatId);
        body.put("text", text);
        return parseMessage(postJson("sendmessage", body, false));
    }

    public TgFile getFile(String fileId) throws IOException, InterruptedException {
        ObjectNode body = mapper.createObjectNode();
        body.put("file_id", fileId);
        JsonNode r = postJson("getFile", body, false); // note capital F, upstream PATH="getFile"
        return new TgFile(
                text(r, "file_id"),
                text(r, "file_unique_id"),
                text(r, "file_path"),
                longVal(r, "file_size"));
    }

    /** getFile + streaming download of /file/bot<token>/<file_path> to target. */
    public Path downloadById(String fileId, Path target) throws IOException, InterruptedException {
        TgFile file = getFile(fileId);
        if (file.filePath() == null || file.filePath().isBlank()) {
            throw new IOException("Telegram did not return a file path.");
        }
        return downloadFilePath(file.filePath(), target);
    }

    public Path downloadFilePath(String filePath, Path target)
            throws IOException, InterruptedException {
        URI uri = URI.create(fileBaseUrl + token + "/" + filePath);
        HttpRequest req = HttpRequest.newBuilder(uri).timeout(requestTimeout).GET().build();
        HttpResponse<InputStream> resp = http.send(req, HttpResponse.BodyHandlers.ofInputStream());
        if (resp.statusCode() != 200) {
            resp.body().close();
            throw new IOException("Unexpected status downloading file: " + resp.statusCode());
        }
        try (InputStream in = resp.body()) {
            Files.copy(in, target);
        }
        return target;
    }

    // --- sendDocument (multipart path, mirroring DefaultAbsSender.execute(SendDocument)) ---

    /**
     * Streaming multipart upload. Upstream's odd but load-bearing shape: part 1 chat_id
     * (text/plain), part 2 binary whose NAME is the file name (application/octet-stream), part 3
     * text field document=attach://<fileName>. Concatenated BodyPublishers stream the file (ofFile)
     * with a known total Content-Length, so no chunking and no whole-file buffering.
     */
    public TgMessage sendDocument(long chatId, Path file, String fileName, String caption)
            throws IOException, InterruptedException {
        String boundary = "----TgClientBoundary" + UUID.randomUUID().toString().replace("-", "");
        String safeName = fileName.replaceAll("[\"\\r\\n]", "_");
        StringBuilder head = new StringBuilder();
        head.append("--")
                .append(boundary)
                .append("\r\n")
                .append("Content-Disposition: form-data; name=\"chat_id\"\r\n")
                .append("Content-Type: text/plain; charset=UTF-8\r\n\r\n")
                .append(chatId)
                .append("\r\n");
        head.append("--")
                .append(boundary)
                .append("\r\n")
                .append("Content-Disposition: form-data; name=\"")
                .append(safeName)
                .append("\"; filename=\"")
                .append(safeName)
                .append("\"\r\n")
                .append("Content-Type: application/octet-stream\r\n\r\n");

        StringBuilder tail = new StringBuilder();
        tail.append("\r\n--")
                .append(boundary)
                .append("\r\n")
                .append("Content-Disposition: form-data; name=\"document\"\r\n")
                .append("Content-Type: text/plain; charset=UTF-8\r\n\r\n")
                .append("attach://")
                .append(safeName)
                .append("\r\n");
        if (caption != null) {
            tail.append("--")
                    .append(boundary)
                    .append("\r\n")
                    .append("Content-Disposition: form-data; name=\"caption\"\r\n")
                    .append("Content-Type: text/plain; charset=UTF-8\r\n\r\n")
                    .append(caption)
                    .append("\r\n");
        }
        tail.append("--").append(boundary).append("--\r\n");

        HttpRequest.BodyPublisher publisher =
                HttpRequest.BodyPublishers.concat(
                        HttpRequest.BodyPublishers.ofByteArray(
                                head.toString().getBytes(StandardCharsets.UTF_8)),
                        HttpRequest.BodyPublishers.ofFile(file),
                        HttpRequest.BodyPublishers.ofByteArray(
                                tail.toString().getBytes(StandardCharsets.UTF_8)));

        HttpRequest req =
                HttpRequest.newBuilder(apiUri("senddocument"))
                        .timeout(requestTimeout)
                        .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                        .POST(publisher)
                        .build();
        HttpResponse<String> resp =
                http.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        return parseMessage(envelope(resp.body()));
    }

    // --- plumbing ---

    private JsonNode postJson(String method, ObjectNode body, boolean isPoll)
            throws IOException, InterruptedException {
        // Upstream BotApiMethod serializes its getMethod() into the JSON body too.
        body.put("method", method);
        HttpRequest req =
                HttpRequest.newBuilder(apiUri(method))
                        .timeout(isPoll ? Duration.ofSeconds(pollTimeoutSec + 25L) : requestTimeout)
                        .header("Content-Type", "application/json")
                        .header("charset", "UTF-8")
                        .POST(
                                HttpRequest.BodyPublishers.ofString(
                                        body.toString(), StandardCharsets.UTF_8))
                        .build();
        HttpResponse<String> resp =
                http.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (isPoll && resp.statusCode() >= 500) {
            throw new TgHttpException(resp.statusCode(), resp.body());
        }
        // Non-poll upstream path never checks HTTP status; ok=false governs.
        return envelope(resp.body());
    }

    private JsonNode envelope(String answer) throws IOException {
        JsonNode root;
        try {
            root = mapper.readTree(answer);
        } catch (RuntimeException e) {
            throw new IOException("Unable to deserialize Telegram response", e);
        }
        if (root == null || !root.path("ok").asBoolean(false)) {
            long retryAfter =
                    root != null ? root.path("parameters").path("retry_after").asLong(-1) : -1;
            throw new TgApiException(
                    root != null ? root.path("error_code").asInt(0) : 0,
                    root != null && root.path("description").stringValue() != null
                            ? root.path("description").stringValue()
                            : "malformed response",
                    retryAfter >= 0 ? retryAfter : null);
        }
        return root.get("result");
    }

    // --- parsing helpers (tree model: unknown fields ignored, like upstream) ---

    private TgUpdate parseUpdate(JsonNode u) {
        return new TgUpdate(
                u.path("update_id").asInt(0),
                u.hasNonNull("message") ? parseMessage(u.get("message")) : null,
                u.hasNonNull("channel_post") ? parseMessage(u.get("channel_post")) : null);
    }

    private TgMessage parseMessage(JsonNode m) {
        if (m == null || m.isNull()) return null;
        Chat chat = null;
        if (m.hasNonNull("chat")) {
            JsonNode c = m.get("chat");
            chat = new Chat(c.path("id").asLong(0), text(c, "type"));
        }
        Long fromId = m.hasNonNull("from") ? m.path("from").path("id").asLong() : null;
        Long senderChatId =
                m.hasNonNull("sender_chat") ? m.path("sender_chat").path("id").asLong() : null;
        Document doc = null;
        if (m.hasNonNull("document")) {
            JsonNode d = m.get("document");
            doc =
                    new Document(
                            text(d, "file_id"),
                            text(d, "file_unique_id"),
                            text(d, "file_name"),
                            text(d, "mime_type"),
                            longVal(d, "file_size"));
        }
        return new TgMessage(
                m.path("message_id").asLong(0), chat, fromId, senderChatId, text(m, "text"), doc);
    }

    private static String text(JsonNode n, String field) {
        return n != null && n.hasNonNull(field) ? n.get(field).stringValue() : null;
    }

    private static long longVal(JsonNode n, String field) {
        return n != null && n.hasNonNull(field) ? n.get(field).asLong(0) : 0L;
    }

    @Override
    public void close() {
        stopPolling();
        http.close();
    }
}
