package stirling.software.proprietary.connectedaccount;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.sun.net.httpserver.HttpServer;

class OAuthHttpScopeRefusalTest {

    @ParameterizedTest
    @ValueSource(
            strings = {
                "AADSTS65001: The user or administrator has not consented to use the application",
                "AADSTS70000: The request was denied because one or more scopes requested are"
                        + " unauthorized or expired",
                "AADSTS500011: The resource principal named https://example.com was not found",
                "AADSTS650057: Invalid resource. The client has requested access to a resource"
                        + " which is not listed in the requested permissions"
            })
    void scopeProblemsLeaveTheGrantUsable(String description) {
        assertThat(OAuthHttp.refusesOnlyTheScope(description)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "AADSTS700082: The refresh token has expired due to inactivity",
                "AADSTS50173: The provided grant has expired due to it being revoked",
                "AADSTS650011 is not a scope refusal"
            })
    void revokedGrantsStillNeedTheUserToSignInAgain(String description) {
        assertThat(OAuthHttp.refusesOnlyTheScope(description)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void onlyWithPurviewOnDoesARefusedScopeKeepTheSignIn(boolean scopeRefusalKeepsGrant)
            throws Exception {
        byte[] body =
                "{\"error\":\"invalid_grant\",\"error_description\":\"AADSTS70000: refused\"}"
                        .getBytes(StandardCharsets.UTF_8);
        HttpServer server =
                HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext(
                "/",
                exchange -> {
                    exchange.sendResponseHeaders(400, body.length);
                    exchange.getResponseBody().write(body);
                    exchange.close();
                });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/token";
            assertThatThrownBy(
                            () -> OAuthHttp.postTokenRequest(url, Map.of(), scopeRefusalKeepsGrant))
                    .isInstanceOfSatisfying(
                            OAuthException.class,
                            e -> assertThat(e.isRevoked()).isEqualTo(!scopeRefusalKeepsGrant));
        } finally {
            server.stop(0);
        }
    }
}
