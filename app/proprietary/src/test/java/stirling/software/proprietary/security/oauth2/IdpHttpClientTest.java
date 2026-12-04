package stirling.software.proprietary.security.oauth2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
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

    private void negotiate(HttpExchange exchange) throws IOException {
        exchange.getRequestBody().readAllBytes();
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
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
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
