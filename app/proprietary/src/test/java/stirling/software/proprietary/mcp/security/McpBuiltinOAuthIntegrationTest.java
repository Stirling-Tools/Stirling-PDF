package stirling.software.proprietary.mcp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;

import stirling.software.common.configuration.Conditions;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.web.CorsConfigurationSource;
import stirling.software.proprietary.mcp.oauth.McpClientMetadataFetcher;
import stirling.software.proprietary.mcp.oauth.McpOAuthController;
import stirling.software.proprietary.mcp.oauth.McpOAuthException;
import stirling.software.proprietary.mcp.oauth.McpOAuthMetadataController;
import stirling.software.proprietary.mcp.oauth.McpOAuthRegistrationLimiter;
import stirling.software.proprietary.mcp.oauth.McpOAuthService;
import stirling.software.proprietary.mcp.oauth.McpTokenMinter;
import stirling.software.proprietary.mcp.oauth.model.McpAuthorizationRequest;
import stirling.software.proprietary.mcp.oauth.model.McpOAuthGrant;
import stirling.software.proprietary.mcp.oauth.repository.McpAuthorizationRequestRepository;
import stirling.software.proprietary.mcp.oauth.repository.McpOAuthClientRepository;
import stirling.software.proprietary.mcp.oauth.repository.McpOAuthGrantRepository;
import stirling.software.proprietary.mcp.oauth.repository.McpRefreshTokenRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.JwtVerificationKey;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.KeyPersistenceServiceInterface;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.testsupport.MockEnvironment;
import stirling.software.proprietary.testsupport.forkb.Instances;
import stirling.software.proprietary.testsupport.forkb.McpFixture;
import stirling.software.proprietary.testsupport.forkb.ServletHarness;
import stirling.software.proprietary.testsupport.forkb.TestConfig;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

import tools.jackson.databind.ObjectMapper;

/**
 * The real MCP chain in builtin mode: public discovery, and only our own MCP tokens accepted.
 * Register and token bind their bodies by hand, as RESTEasy would.
 */
class McpBuiltinOAuthIntegrationTest {

    private static final String ISSUER = "http://localhost";
    private static final String RESOURCE_ID = ISSUER + "/mcp";
    private static final String KEY_ID = "builtin-test-key";
    private static final KeyPair KEY_PAIR = rsa();

    private TestConfig config;
    private ServletHarness server;
    private McpTokenMinter minter;
    private McpOAuthService oauth;
    private McpOAuthGrantRepository grants;

    private static KeyPair rsa() {
        try {
            KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
            gen.initialize(2048);
            return gen.generateKeyPair();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    @BeforeEach
    void start() {
        config = McpFixture.enabled();
        ApplicationProperties props = new ApplicationProperties();
        props.getMcp().setEnabled(true);
        props.getMcp().getAuth().setMode("builtin");
        props.getMcp().getAuth().setResourceId(RESOURCE_ID);
        props.getAutomaticallyGenerated().setAppVersion("test");

        KeyPersistenceServiceInterface keys = mock(KeyPersistenceServiceInterface.class);
        JwtVerificationKey active =
                new JwtVerificationKey(
                        KEY_ID,
                        Base64.getEncoder().encodeToString(KEY_PAIR.getPublic().getEncoded()));
        when(keys.getActiveKey()).thenReturn(active);
        when(keys.getKeyPair(KEY_ID)).thenReturn(Optional.of(KEY_PAIR));
        minter = new McpTokenMinter(keys);

        McpOAuthClientRepository clients = mock(McpOAuthClientRepository.class);
        when(clients.save(any())).thenAnswer(i -> i.getArgument(0));
        // test-user has connected client "c"; client "revoked" has no standing grant.
        grants = mock(McpOAuthGrantRepository.class);
        when(grants.findByUsernameAndClientId(anyString(), anyString()))
                .thenReturn(Optional.empty());
        when(grants.findByUsernameAndClientId("test-user", "c"))
                .thenReturn(
                        Optional.of(
                                McpOAuthGrant.builder()
                                        .id(1L)
                                        .username("test-user")
                                        .clientId("c")
                                        .build()));
        UserRepository userRepository = mock(UserRepository.class);
        User repoAccount = mock(User.class);
        when(repoAccount.isEnabled()).thenReturn(true);
        when(userRepository.findByUsernameIgnoreCase(anyString())).thenReturn(Optional.empty());
        when(userRepository.findByUsernameIgnoreCase("test-user"))
                .thenReturn(Optional.of(repoAccount));
        oauth =
                new McpOAuthService(
                        props,
                        clients,
                        mock(McpAuthorizationRequestRepository.class),
                        grants,
                        mock(McpRefreshTokenRepository.class),
                        minter,
                        new McpClientMetadataFetcher(),
                        Instances.of(userRepository));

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
                        Instances.of(minter),
                        Instances.of(oauth),
                        new MockEnvironment());
        ObjectMapper mapper = new ObjectMapper();
        McpOAuthMetadataController metadata = new McpOAuthMetadataController(oauth, minter, props);
        McpOAuthController oauthController =
                new McpOAuthController(oauth, new McpOAuthRegistrationLimiter(props));
        server =
                new ServletHarness(security)
                        .route(
                                "POST",
                                "/mcp",
                                McpFixture.endpoint(McpFixture.controller(props, mapper), mapper))
                        .route(
                                "GET",
                                McpOAuthMetadataController.METADATA_PATH,
                                (req, res) ->
                                        ServletHarness.write(
                                                res,
                                                metadata.authorizationServerMetadata(),
                                                mapper))
                        .route(
                                "GET",
                                McpOAuthMetadataController.JWKS_PATH,
                                (req, res) -> ServletHarness.write(res, metadata.jwks(), mapper))
                        .route(
                                "POST",
                                McpOAuthController.REGISTER_PATH,
                                (req, res) -> {
                                    try {
                                        ServletHarness.write(
                                                res, oauthController.register(req), mapper);
                                    } catch (McpOAuthException e) {
                                        ServletHarness.write(
                                                res,
                                                oauthController.handleOAuthErrorMapping(e),
                                                mapper);
                                    }
                                })
                        .route(
                                "POST",
                                McpOAuthController.TOKEN_PATH,
                                (req, res) -> {
                                    try {
                                        ServletHarness.write(
                                                res,
                                                oauthController.token(
                                                        req.getParameter("grant_type"),
                                                        req.getParameter("code"),
                                                        req.getParameter("client_id"),
                                                        req.getParameter("redirect_uri"),
                                                        req.getParameter("code_verifier"),
                                                        req.getParameter("refresh_token"),
                                                        req.getHeader("Authorization")),
                                                mapper);
                                    } catch (McpOAuthException e) {
                                        ServletHarness.write(
                                                res,
                                                oauthController.handleOAuthErrorMapping(e),
                                                mapper);
                                    }
                                });
    }

    @AfterEach
    void stop() {
        config.close();
        Conditions.reset();
    }

    @Test
    void authorizationServerMetadataIsPublicAndAdvertisesWhatChatGptNeeds() throws Exception {
        MockHttpServletResponse response = get("/.well-known/oauth-authorization-server");
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString())
                .contains("\"issuer\":\"" + ISSUER + "\"")
                .contains("\"client_id_metadata_document_supported\":true")
                .contains("\"authorization_response_iss_parameter_supported\":true")
                .contains("\"code_challenge_methods_supported\":[\"S256\"]")
                .contains("offline_access")
                .contains("/oauth/authorize")
                .contains("/api/v1/mcp/oauth/register");
    }

    @Test
    void protectedResourceMetadataPointsAtTheBuiltinIssuer() throws Exception {
        MockHttpServletResponse response = get("/.well-known/oauth-protected-resource/mcp");
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString())
                .contains("authorization_servers")
                .contains(ISSUER);
    }

    @Test
    void jwksPublishesTheSigningKey() throws Exception {
        MockHttpServletResponse response = get("/.well-known/jwks.json");
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains(KEY_ID);
    }

    @Test
    void mintedTokenCallsTools() throws Exception {
        String token =
                minter.mintAccessToken(
                        ISSUER,
                        "test-user",
                        RESOURCE_ID,
                        "mcp.tools.read mcp.tools.write",
                        "c",
                        1L,
                        5);
        MockHttpServletResponse response =
                postMcp(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}");
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains("stirling_describe_operation");
    }

    @Test
    void tokenForARevokedAppIsRejected() throws Exception {
        String token =
                minter.mintAccessToken(
                        ISSUER,
                        "test-user",
                        RESOURCE_ID,
                        "mcp.tools.read mcp.tools.write",
                        "revoked",
                        1L,
                        5);
        MockHttpServletResponse response =
                postMcp(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}");
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void appSessionStyleTokenSignedWithTheSameKeyIsRejected() throws Exception {
        JWTClaimsSet claims =
                new JWTClaimsSet.Builder()
                        .issuer(ISSUER)
                        .subject("test-user")
                        .audience(List.of(RESOURCE_ID))
                        .claim("scope", "mcp.tools.read mcp.tools.write")
                        .issueTime(Date.from(Instant.now().minusSeconds(5)))
                        .expirationTime(Date.from(Instant.now().plusSeconds(300)))
                        .build();
        SignedJWT jwt =
                new SignedJWT(
                        new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KEY_ID).build(), claims);
        jwt.sign(new RSASSASigner(KEY_PAIR.getPrivate()));

        MockHttpServletResponse response =
                postMcp(jwt.serialize(), "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}");
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void reconnectingTheSameClientDoesNotReviveItsRevokedJwt() throws Exception {
        String clientId = "reconnect";
        var original =
                McpOAuthGrant.builder().id(40L).username("test-user").clientId(clientId).build();
        var current = new java.util.concurrent.atomic.AtomicReference<McpOAuthGrant>(original);
        when(grants.findByUsernameAndClientId("test-user", clientId))
                .thenAnswer(i -> Optional.ofNullable(current.get()));
        when(grants.findById(40L)).thenReturn(Optional.of(original));
        org.mockito.Mockito.doAnswer(
                        i -> {
                            current.set(null);
                            return null;
                        })
                .when(grants)
                .delete(original);
        String old =
                minter.mintAccessToken(
                        ISSUER,
                        "test-user",
                        RESOURCE_ID,
                        "mcp.tools.read mcp.tools.write",
                        clientId,
                        40L,
                        5);
        String list = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}";
        assertThat(postMcp(old, list).getStatus()).isEqualTo(200);
        assertThat(oauth.revokeGrant("test-user", 40L)).isTrue();
        assertThat(postMcp(old, list).getStatus()).isEqualTo(401);
        when(grants.save(any()))
                .thenAnswer(
                        i -> {
                            McpOAuthGrant granted = i.getArgument(0);
                            granted.setId(41L);
                            current.set(granted);
                            return granted;
                        });
        oauth.approve(
                McpAuthorizationRequest.builder()
                        .username("test-user")
                        .clientId(clientId)
                        .scope("mcp.tools.read mcp.tools.write")
                        .redirectUri("https://client.example/callback")
                        .status(McpAuthorizationRequest.Status.PENDING)
                        .build());
        assertThat(postMcp(old, list).getStatus()).isEqualTo(401);
        String fresh =
                minter.mintAccessToken(
                        ISSUER,
                        "test-user",
                        RESOURCE_ID,
                        "mcp.tools.read mcp.tools.write",
                        clientId,
                        41L,
                        5);
        assertThat(postMcp(fresh, list).getStatus()).isEqualTo(200);
    }

    @Test
    void anAccessTokenWithoutItsGrantIdentityIsRejected() throws Exception {
        String valid =
                minter.mintAccessToken(
                        ISSUER, "test-user", RESOURCE_ID, "mcp.tools.read", "c", 1L, 5);
        SignedJWT source = SignedJWT.parse(valid);
        var claims =
                new JWTClaimsSet.Builder(source.getJWTClaimsSet())
                        .claim(McpTokenMinter.GRANT_ID_CLAIM, null)
                        .build();
        var old = new SignedJWT(source.getHeader(), claims);
        old.sign(new RSASSASigner(KEY_PAIR.getPrivate()));
        assertThat(
                        postMcp(
                                        old.serialize(),
                                        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}")
                                .getStatus())
                .isEqualTo(401);
    }

    @Test
    void tokenForAnotherAudienceIsRejected() throws Exception {
        String token =
                minter.mintAccessToken(
                        ISSUER, "test-user", "https://elsewhere/mcp", "mcp.tools.read", "c", 1L, 5);
        MockHttpServletResponse response =
                postMcp(token, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}");
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void dynamicRegistrationReturnsAPublicClient() throws Exception {
        MockHttpServletResponse response =
                server.send(
                        ServletHarness.json(
                                "POST",
                                "/api/v1/mcp/oauth/register",
                                "{\"client_name\":\"Claude\",\"redirect_uris\":"
                                        + "[\"https://claude.ai/api/mcp/auth_callback\"]}"));
        assertThat(response.getStatus()).isEqualTo(201);
        assertThat(response.getContentAsString())
                .contains("\"token_endpoint_auth_method\":\"none\"")
                .contains("offline_access");
    }

    @Test
    void unknownGrantTypeIsAnOAuthError() throws Exception {
        MockHttpServletRequest request =
                new MockHttpServletRequest("POST", "/api/v1/mcp/oauth/token");
        request.setContentType("application/x-www-form-urlencoded");
        request.setContent("grant_type=password".getBytes(StandardCharsets.UTF_8));
        request.setParameter("grant_type", "password");
        MockHttpServletResponse response = server.send(request);
        assertThat(response.getStatus()).isEqualTo(400);
        assertThat(response.getContentAsString()).contains("unsupported_grant_type");
    }

    private MockHttpServletResponse get(String path) throws Exception {
        return server.send(new MockHttpServletRequest("GET", path));
    }

    private MockHttpServletResponse postMcp(String token, String body) throws Exception {
        MockHttpServletRequest request = ServletHarness.json("POST", "/mcp", body);
        request.addHeader("Authorization", "Bearer " + token);
        return server.send(request);
    }
}
