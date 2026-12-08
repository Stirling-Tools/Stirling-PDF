package stirling.software.proprietary.mcp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;

import stirling.software.common.configuration.Conditions;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.web.CorsConfigurationSource;
import stirling.software.proprietary.mcp.oauth.McpOAuthService;
import stirling.software.proprietary.mcp.oauth.McpTokenMinter;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.testsupport.MockEnvironment;
import stirling.software.proprietary.testsupport.forkb.Instances;
import stirling.software.proprietary.testsupport.forkb.McpFixture;
import stirling.software.proprietary.testsupport.forkb.ServletHarness;
import stirling.software.proprietary.testsupport.forkb.StubHttpEndpoint;
import stirling.software.proprietary.testsupport.forkb.TestConfig;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

import tools.jackson.databind.ObjectMapper;

/**
 * OAuth through the real {@link McpSecurityConfig} chain into the real MCP resource; RSA-signed
 * JWTs are validated against JWKS the resource server fetches over loopback HTTP.
 */
class McpOAuthIntegrationTest {

    private static final String ISSUER = "https://test-issuer.example.com";
    private static final String RESOURCE_ID = "http://localhost/mcp";

    private static StubHttpEndpoint jwksServer;
    private static RSAPrivateKey privateKey;
    private static final String KEY_ID = "mcp-test-key";

    private TestConfig config;
    private ServletHarness server;

    @BeforeAll
    static void startJwks() throws Exception {
        KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
        gen.initialize(2048);
        KeyPair kp = gen.generateKeyPair();
        privateKey = (RSAPrivateKey) kp.getPrivate();
        RSAPublicKey publicKey = (RSAPublicKey) kp.getPublic();

        RSAKey jwk = new RSAKey.Builder(publicKey).keyID(KEY_ID).build();
        jwksServer = new StubHttpEndpoint("/jwks");
        jwksServer.respondWith(new JWKSet(jwk).toString(), "application/json");
    }

    @AfterAll
    static void stopJwks() {
        if (jwksServer != null) {
            jwksServer.close();
        }
    }

    @BeforeEach
    void start() {
        config = McpFixture.enabled();
        ApplicationProperties props = new ApplicationProperties();
        props.getMcp().setEnabled(true);
        props.getMcp().setMaxRequestBytes(256L * 1024);
        props.getMcp().getAuth().setIssuerUri(ISSUER);
        props.getMcp().getAuth().setJwksUri(jwksServer.uri());
        props.getMcp().getAuth().setResourceId(RESOURCE_ID);
        props.getAutomaticallyGenerated().setAppVersion("test");

        // Only 'test-user' is a provisioned, enabled account.
        UserService users = mock(UserService.class);
        User account = mock(User.class);
        when(account.isEnabled()).thenReturn(true);
        when(account.getUsername()).thenReturn("test-user");
        when(users.findByUsernameIgnoreCase(anyString())).thenReturn(Optional.empty());
        when(users.findByUsernameIgnoreCase("test-user")).thenReturn(Optional.of(account));

        McpSecurityConfig security =
                new McpSecurityConfig(
                        props,
                        users,
                        Instances.<CorsConfigurationSource>of(null),
                        Instances.<McpTokenMinter>of(null),
                        Instances.<McpOAuthService>of(null),
                        new MockEnvironment());
        ObjectMapper mapper = new ObjectMapper();
        server =
                new ServletHarness(security)
                        .route(
                                "POST",
                                "/mcp",
                                McpFixture.endpoint(McpFixture.controller(props, mapper), mapper));
    }

    @AfterEach
    void stop() {
        config.close();
        Conditions.reset();
    }

    @Test
    void noToken_returns401WithResourceMetadataHeader() throws Exception {
        MockHttpServletResponse response =
                postMcp(null, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}");
        assertThat(response.getStatus()).isEqualTo(401);
        String wwwAuth = String.valueOf(response.getHeader("WWW-Authenticate"));
        assertThat(wwwAuth).contains("resource_metadata=");
        // The advertised URL must be the RFC 9728 path-inserted form for the /mcp resource.
        assertThat(wwwAuth).contains("/.well-known/oauth-protected-resource/mcp");
    }

    @Test
    void validToken_callsToolsListSuccessfully() throws Exception {
        String token =
                mintToken(
                        ISSUER,
                        List.of(RESOURCE_ID),
                        "mcp.tools.read mcp.tools.write",
                        Instant.now().plusSeconds(300));
        MockHttpServletResponse response =
                postMcp(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}");
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains("stirling_describe_operation");
    }

    @Test
    void wrongAudience_isRejected() throws Exception {
        String token =
                mintToken(
                        ISSUER,
                        List.of("https://some-other-resource.example.com"),
                        "mcp.tools.read",
                        Instant.now().plusSeconds(300));
        MockHttpServletResponse response =
                postMcp(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}");
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void expiredToken_isRejected() throws Exception {
        String token =
                mintToken(
                        ISSUER,
                        List.of(RESOURCE_ID),
                        "mcp.tools.read",
                        Instant.now().minusSeconds(60));
        MockHttpServletResponse response =
                postMcp(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}");
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void validTokenButNoStirlingAccount_isRejectedWith403() throws Exception {
        // 'ghost-user' is not provisioned, so account-binding rejects an otherwise-valid token.
        String token =
                mintToken(
                        "ghost-user",
                        ISSUER,
                        List.of(RESOURCE_ID),
                        "mcp.tools.read mcp.tools.write",
                        Instant.now().plusSeconds(300));
        MockHttpServletResponse response =
                postMcp(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}");
        assertThat(response.getStatus()).isEqualTo(403);
    }

    @Test
    void oversizedBody_isRejectedWith413() throws Exception {
        String token =
                mintToken(
                        ISSUER,
                        List.of(RESOURCE_ID),
                        "mcp.tools.read mcp.tools.write",
                        Instant.now().plusSeconds(300));
        StringBuilder big =
                new StringBuilder("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"x\",\"params\":\"");
        big.append("A".repeat(300 * 1024));
        big.append("\"}");
        // The filter rejects on Content-Length alone, before the body is read.
        MockHttpServletRequest request = ServletHarness.json("POST", "/mcp", big.toString());
        request.addHeader("Authorization", "Bearer " + token);
        MockHttpServletResponse response = server.send(request);
        assertThat(response.getStatus()).isEqualTo(413);
    }

    @Test
    void oversizedChunkedBody_isRejectedWith413() throws Exception {
        // No Content-Length (chunked transfer) exercises the streaming cap rather than the fast
        // check.
        String token =
                mintToken(
                        ISSUER,
                        List.of(RESOURCE_ID),
                        "mcp.tools.read mcp.tools.write",
                        Instant.now().plusSeconds(300));
        byte[] big =
                ("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"x\",\"params\":\""
                                + "A".repeat(300 * 1024)
                                + "\"}")
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8);
        MockHttpServletRequest request =
                new MockHttpServletRequest("POST", "/mcp") {
                    @Override
                    public int getContentLength() {
                        return -1;
                    }
                };
        request.setContentType("application/json");
        request.setContent(big);
        request.addHeader("Authorization", "Bearer " + token);
        MockHttpServletResponse response = server.send(request);
        assertThat(response.getStatus()).isEqualTo(413);
    }

    @Test
    void malformedJson_returnsJsonRpcParseErrorEnvelope() throws Exception {
        // Unparseable JSON must be wrapped as a JSON-RPC Parse error (-32700), not an HTML 400.
        // The mapper's registration is runtime wiring; this drives the resource's own handler.
        String token =
                mintToken(
                        ISSUER,
                        List.of(RESOURCE_ID),
                        "mcp.tools.read mcp.tools.write",
                        Instant.now().plusSeconds(300));
        MockHttpServletResponse response = postMcp(token, "{ this is not valid json ");
        assertThat(response.getStatus()).isEqualTo(400);
        assertThat(response.getContentAsString()).contains("-32700");
    }

    @Test
    void metadataEndpoint_isReachableWithoutToken() throws Exception {
        MockHttpServletResponse response =
                server.send(
                        new MockHttpServletRequest("GET", "/.well-known/oauth-protected-resource"));
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains(RESOURCE_ID);
        assertThat(response.getContentAsString()).contains(ISSUER);
        assertThat(response.getContentAsString()).contains("mcp.tools.read");
    }

    @Test
    void pathInsertedMetadataEndpoint_servesCustomizedMetadata() throws Exception {
        // RFC 9728 path-inserted form for the /mcp resource. Must be served by the MCP chain
        // with authorization_servers populated; a default/uncustomized document here makes MCP
        // clients fall back to treating this server as its own authorization server.
        MockHttpServletResponse response =
                server.send(
                        new MockHttpServletRequest(
                                "GET", "/.well-known/oauth-protected-resource/mcp"));
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains(RESOURCE_ID);
        assertThat(response.getContentAsString()).contains("authorization_servers");
        assertThat(response.getContentAsString()).contains(ISSUER);
        assertThat(response.getContentAsString()).contains("mcp.tools.read");
    }

    private MockHttpServletResponse postMcp(String token, String body) throws Exception {
        MockHttpServletRequest request = ServletHarness.json("POST", "/mcp", body);
        if (token != null) {
            request.addHeader("Authorization", "Bearer " + token);
        }
        return server.send(request);
    }

    private static String mintToken(
            String issuer, List<String> audience, String scope, Instant expiry) {
        return mintToken("test-user", issuer, audience, scope, expiry);
    }

    private static String mintToken(
            String subject, String issuer, List<String> audience, String scope, Instant expiry) {
        try {
            JWTClaimsSet claims =
                    new JWTClaimsSet.Builder()
                            .issuer(issuer)
                            .subject(subject)
                            .audience(audience)
                            .claim("scope", scope)
                            .issueTime(Date.from(Instant.now().minusSeconds(5)))
                            .expirationTime(Date.from(expiry))
                            .build();
            SignedJWT jwt =
                    new SignedJWT(
                            new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KEY_ID).build(),
                            claims);
            jwt.sign(new RSASSASigner(privateKey));
            return jwt.serialize();
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }
}
