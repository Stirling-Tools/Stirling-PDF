package stirling.software.proprietary.security.oauth2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.zip.GZIPOutputStream;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.security.oauth2.client.endpoint.OAuth2AuthorizationCodeGrantRequest;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.security.oauth2.core.endpoint.OAuth2AccessTokenResponse;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationExchange;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationResponse;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;

/** Token exchange through an IdP proxy that compresses with whatever the client offers. */
class IdpHttpClientTest {

    private static final String TOKEN_JSON =
            "{\"access_token\":\"authelia_at_abc\",\"expires_in\":3599,\"id_token\":\"eyJ.a.b\","
                    + "\"scope\":\"openid profile email\",\"token_type\":\"bearer\"}";

    // TOKEN_JSON Brotli-encoded, as Traefik or Cloudflare would send it.
    private static final byte[] TOKEN_BR =
            Base64.getDecoder()
                    .decode(
                            "G30AIBwHztk8foTW0IaoM3Vb6qM/BUsZux48iEFuEJtFJ6dvi8zU5NXJAft3Oz5pLQlIg4Dy"
                                    + "lIUkM8bT40snVvpDdGvGSlFFeQf+N3OjtpFDscRrJnNUlgh65/gtcHKDYp2Ga5w4OA==");

    private HttpServer server;
    private volatile String acceptEncoding;
    private volatile String sentEncoding;
    private volatile boolean ignoreAcceptEncoding;
    private volatile int errorStatus;
    private volatile byte[] rawBody;

    @BeforeEach
    void startIdp() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/token", this::negotiate);
        server.start();
    }

    @AfterEach
    void stopIdp() {
        server.stop(0);
    }

    @Test
    void tokenExchangeSucceedsBehindCompressingProxy() {
        OAuth2AccessTokenResponse response =
                IdpHttpClient.authorizationCodeTokenClient(false).getTokenResponse(grantRequest());

        assertThat(response.getAccessToken().getTokenValue()).isEqualTo("authelia_at_abc");
        assertThat(sentEncoding).isEqualTo("gzip");
    }

    @Test
    void advertisesOnlyEncodingsItCanDecodeSafely() {
        IdpHttpClient.authorizationCodeTokenClient(false).getTokenResponse(grantRequest());

        List<String> offered = Arrays.stream(acceptEncoding.split(",")).map(String::trim).toList();
        assertThat(offered).containsOnly("gzip", "x-gzip", "deflate");
    }

    @Test
    void failedExchangeLogsWhatTheIdpSentWithoutTheBody() {
        ignoreAcceptEncoding = true;
        Logger logger = (Logger) LoggerFactory.getLogger(IdpHttpClient.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            assertThatThrownBy(
                            () ->
                                    IdpHttpClient.authorizationCodeTokenClient(false)
                                            .getTokenResponse(grantRequest()))
                    .isInstanceOf(RuntimeException.class);
        } finally {
            logger.detachAppender(appender);
        }

        assertThat(appender.list).hasSize(1);
        String line = appender.list.get(0).getFormattedMessage();
        assertThat(line)
                .contains("failed")
                .contains("Content-Encoding=br")
                .contains("compressed the reply with 'br'")
                .doesNotContain("authelia_at_abc");
    }

    @Test
    void debugLoggingReportsSuccessfulExchanges() {
        Logger logger = (Logger) LoggerFactory.getLogger(IdpHttpClient.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            IdpHttpClient.authorizationCodeTokenClient(true).getTokenResponse(grantRequest());
        } finally {
            logger.detachAppender(appender);
        }

        String line = appender.list.get(0).getFormattedMessage();
        assertThat(line)
                .contains("succeeded")
                .contains("Content-Encoding=gzip")
                .doesNotContain("authelia_at_abc");
    }

    @Test
    void rejectedClientKeepsTheProviderErrorCodeAndLogsNoDescription() {
        errorStatus = 400;
        rawBody =
                "{\"error\":\"invalid_client\",\"error_description\":\"MSIS9622: Client authentication failed for secret-hint-123\"}"
                        .getBytes(StandardCharsets.UTF_8);
        ListAppender<ILoggingEvent> appender = attachAppender();
        try {
            assertThatThrownBy(
                            () ->
                                    IdpHttpClient.authorizationCodeTokenClient(false)
                                            .getTokenResponse(grantRequest()))
                    .isInstanceOfSatisfying(
                            OAuth2AuthorizationException.class,
                            e ->
                                    assertThat(e.getError().getErrorCode())
                                            .isEqualTo("invalid_client"));
        } finally {
            detachAppender(appender);
        }

        String line = appender.list.get(0).getFormattedMessage();
        assertThat(line)
                .contains("error=invalid_client")
                .contains("status=400")
                .doesNotContain("MSIS9622")
                .doesNotContain("secret-hint-123");
    }

    @Test
    void unparseableCompleteBodyIsNotReportedAsCutShort() {
        byte[] body = new byte[1024 * 1024];
        Arrays.fill(body, (byte) 'x');
        rawBody = body;
        ListAppender<ILoggingEvent> appender = attachAppender();
        try {
            assertThatThrownBy(
                            () ->
                                    IdpHttpClient.authorizationCodeTokenClient(false)
                                            .getTokenResponse(grantRequest()))
                    .isInstanceOf(RuntimeException.class);
        } finally {
            detachAppender(appender);
        }

        assertThat(appender.list.get(0).getFormattedMessage()).doesNotContain("cut short");
    }

    @Test
    void bodyEndingBeforeContentLengthIsReportedAsCutShort() throws IOException {
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            Thread idp =
                    new Thread(
                            () -> {
                                try (Socket client = socket.accept()) {
                                    readRequestHead(client.getInputStream());
                                    OutputStream out = client.getOutputStream();
                                    out.write(
                                            ("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                                                            + "Content-Length: 500\r\nConnection: close\r\n\r\n"
                                                            + "{\"access_token\":\"a")
                                                    .getBytes(StandardCharsets.US_ASCII));
                                    out.flush();
                                } catch (IOException ignored) {
                                }
                            });
            idp.start();
            ListAppender<ILoggingEvent> appender = attachAppender();
            try {
                assertThatThrownBy(
                                () ->
                                        IdpHttpClient.authorizationCodeTokenClient(false)
                                                .getTokenResponse(
                                                        grantRequest(
                                                                "http://127.0.0.1:"
                                                                        + socket.getLocalPort())))
                        .isInstanceOf(RuntimeException.class);
            } finally {
                detachAppender(appender);
            }

            assertThat(appender.list.get(0).getFormattedMessage()).contains("cut short");
        }
    }

    private static void readRequestHead(InputStream in) throws IOException {
        int matched = 0;
        byte[] terminator = {'\r', '\n', '\r', '\n'};
        int next;
        while (matched < terminator.length && (next = in.read()) >= 0) {
            matched = next == terminator[matched] ? matched + 1 : (next == '\r' ? 1 : 0);
        }
    }

    private static ListAppender<ILoggingEvent> attachAppender() {
        Logger logger = (Logger) LoggerFactory.getLogger(IdpHttpClient.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        return appender;
    }

    private static void detachAppender(ListAppender<ILoggingEvent> appender) {
        ((Logger) LoggerFactory.getLogger(IdpHttpClient.class)).detachAppender(appender);
    }

    private void negotiate(HttpExchange exchange) throws IOException {
        exchange.getRequestBody().readAllBytes();
        if (rawBody != null) {
            exchange.getResponseHeaders().set("Content-Type", "application/json;charset=utf-8");
            exchange.sendResponseHeaders(errorStatus == 0 ? 200 : errorStatus, rawBody.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(rawBody);
            }
            return;
        }
        acceptEncoding = String.valueOf(exchange.getRequestHeaders().getFirst("Accept-Encoding"));
        byte[] body = TOKEN_JSON.getBytes(StandardCharsets.UTF_8);
        sentEncoding = "identity";
        if (ignoreAcceptEncoding || acceptEncoding.contains("br")) {
            body = TOKEN_BR;
            sentEncoding = "br";
        } else if (acceptEncoding.contains("gzip")) {
            ByteArrayOutputStream gzipped = new ByteArrayOutputStream();
            try (GZIPOutputStream gzip = new GZIPOutputStream(gzipped)) {
                gzip.write(body);
            }
            body = gzipped.toByteArray();
            sentEncoding = "gzip";
        }
        exchange.getResponseHeaders().set("Content-Type", "application/json;charset=utf-8");
        if (!"identity".equals(sentEncoding)) {
            exchange.getResponseHeaders().set("Content-Encoding", sentEncoding);
        }
        exchange.sendResponseHeaders(200, body.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(body);
        }
    }

    private OAuth2AuthorizationCodeGrantRequest grantRequest() {
        return grantRequest("http://127.0.0.1:" + server.getAddress().getPort());
    }

    private OAuth2AuthorizationCodeGrantRequest grantRequest(String base) {
        String redirect = "https://pdf.example/login/oauth2/code/Authelia";
        ClientRegistration registration =
                ClientRegistration.withRegistrationId("Authelia")
                        .clientId("client")
                        .clientSecret("secret")
                        .clientAuthenticationMethod(ClientAuthenticationMethod.CLIENT_SECRET_BASIC)
                        .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                        .redirectUri(redirect)
                        .authorizationUri(base + "/authorize")
                        .tokenUri(base + "/token")
                        .scope("openid")
                        .build();
        OAuth2AuthorizationRequest request =
                OAuth2AuthorizationRequest.authorizationCode()
                        .authorizationUri(base + "/authorize")
                        .clientId("client")
                        .redirectUri(redirect)
                        .state("state")
                        .build();
        OAuth2AuthorizationResponse response =
                OAuth2AuthorizationResponse.success("code")
                        .redirectUri(redirect)
                        .state("state")
                        .build();
        return new OAuth2AuthorizationCodeGrantRequest(
                registration, new OAuth2AuthorizationExchange(request, response));
    }
}
