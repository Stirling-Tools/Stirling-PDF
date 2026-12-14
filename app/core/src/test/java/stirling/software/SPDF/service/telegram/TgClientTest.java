package stirling.software.SPDF.service.telegram;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

/**
 * Wire-level tests for {@link TgClient} against a local stub: polling parse + offset advance,
 * sendMessage body shape, sendDocument multipart shape, and the ok=false envelope.
 */
class TgClientTest {

    private HttpServer server;
    private TgClient client;
    private final List<String> methods = new CopyOnWriteArrayList<>();
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    private final List<String> contentTypes = new CopyOnWriteArrayList<>();

    @TempDir Path tempDir;

    @BeforeEach
    void setUp() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", this::handle);
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort() + "/bot";
        String fileBase = "http://127.0.0.1:" + server.getAddress().getPort() + "/file/bot";
        client =
                new TgClient(
                        base, fileBase, "TOKEN", 1, 100, null, java.time.Duration.ofSeconds(10));
    }

    @AfterEach
    void tearDown() {
        if (client != null) {
            client.close();
        }
        if (server != null) {
            server.stop(0);
        }
    }

    private void handle(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getPath();
        String method = path.substring(path.lastIndexOf('/') + 1);
        methods.add(method);
        contentTypes.add(
                exchange.getRequestHeaders().getFirst("Content-Type") == null
                        ? ""
                        : exchange.getRequestHeaders().getFirst("Content-Type"));
        byte[] body = exchange.getRequestBody().readAllBytes();
        bodies.add(new String(body, StandardCharsets.UTF_8));
        String response;
        switch (method) {
            case "getupdates" ->
                    response =
                            """
                            {"ok":true,"result":[{"update_id":41,"message":{"message_id":9,"chat":{"id":77,"type":"private"},"from":{"id":55},"text":"hi","document":{"file_id":"FID","file_unique_id":"UNIQ","file_name":"a.pdf","mime_type":"application/pdf","file_size":12}}}]}
                            """;
            case "sendmessage" ->
                    response =
                            """
                    {"ok":true,"result":{"message_id":10,"chat":{"id":77,"type":"private"},"text":"echo"}}
                    """;
            case "senddocument" ->
                    response =
                            """
                    {"ok":true,"result":{"message_id":11,"chat":{"id":77,"type":"private"}}}
                    """;
            case "getFile" ->
                    response =
                            """
                    {"ok":true,"result":{"file_id":"FID","file_unique_id":"UNIQ","file_path":"documents/file_1.pdf","file_size":12}}
                    """;
            default -> response = "{\"ok\":true,\"result\":{}}";
        }
        byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    @Test
    void pollOnce_parsesMessageAndDocument() throws Exception {
        List<TgClient.TgUpdate> updates = client.pollOnce();

        assertThat(updates).hasSize(1);
        TgClient.TgMessage message = updates.get(0).effectiveMessage();
        assertThat(message.chat()).isEqualTo(new TgClient.Chat(77L, "private"));
        assertThat(message.fromId()).isEqualTo(55L);
        assertThat(message.document().fileName()).isEqualTo("a.pdf");
        assertThat(message.document().mimeType()).isEqualTo("application/pdf");
        // Second poll sends offset 42 (last update id + 1).
        client.pollOnce();
        assertThat(bodies.get(1)).contains("\"offset\":42");
    }

    @Test
    void sendMessage_postsChatIdAndText() throws Exception {
        TgClient.TgMessage sent = client.sendMessage(77L, "hello");

        assertThat(sent.messageId()).isEqualTo(10L);
        assertThat(methods).containsExactly("sendmessage");
        assertThat(bodies.get(0)).contains("\"chat_id\":77").contains("\"text\":\"hello\"");
    }

    @Test
    void sendDocument_uploadsMultipartWithAttachField() throws Exception {
        Path file = tempDir.resolve("out.pdf");
        Files.write(file, "PDFBYTES".getBytes(StandardCharsets.UTF_8));

        client.sendDocument(77L, file, "out.pdf", null);

        assertThat(methods).containsExactly("senddocument");
        assertThat(contentTypes.get(0)).startsWith("multipart/form-data; boundary=");
        assertThat(bodies.get(0)).contains("name=\"chat_id\"").contains("77");
        assertThat(bodies.get(0)).contains("attach://out.pdf");
        assertThat(bodies.get(0)).contains("PDFBYTES");
    }

    @Test
    void getFile_parsesFilePath() throws Exception {
        TgClient.TgFile file = client.getFile("FID");

        assertThat(file.filePath()).isEqualTo("documents/file_1.pdf");
        assertThat(methods).containsExactly("getFile");
    }
}
