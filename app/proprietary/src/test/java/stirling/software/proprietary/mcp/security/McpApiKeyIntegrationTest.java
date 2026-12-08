package stirling.software.proprietary.mcp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.function.UnaryOperator;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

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
import stirling.software.proprietary.testsupport.forkb.TestConfig;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

import tools.jackson.databind.ObjectMapper;

/** {@code mcp.auth.mode=apikey} through main's real security chain and the real MCP resource. */
class McpApiKeyIntegrationTest {

    private static final String VALID_KEY = "stirling-test-key-abc123";

    private TestConfig config;
    private ServletHarness server;

    @BeforeEach
    void start() {
        config = McpFixture.enabled();
        ApplicationProperties props = new ApplicationProperties();
        props.getMcp().setEnabled(true);
        props.getMcp().getAuth().setMode("apikey");
        props.getAutomaticallyGenerated().setAppVersion("test");

        UserService users = mock(UserService.class);
        User account = mock(User.class);
        when(account.isEnabled()).thenReturn(true);
        when(account.getUsername()).thenReturn("alice");
        when(users.getUserByApiKey(anyString())).thenReturn(Optional.empty());
        when(users.getUserByApiKey(VALID_KEY)).thenReturn(Optional.of(account));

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
    void validApiKeyViaHeader_callsToolsList() throws Exception {
        MockHttpServletResponse response =
                postMcp(
                        r -> header(r, "X-API-KEY", VALID_KEY),
                        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}");
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains("stirling_describe_operation");
    }

    @Test
    void validApiKeyViaBearer_callsToolsList() throws Exception {
        MockHttpServletResponse response =
                postMcp(
                        r -> header(r, "Authorization", "Bearer " + VALID_KEY),
                        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}");
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains("stirling_describe_operation");
    }

    @Test
    void noKey_isRejectedWith401() throws Exception {
        MockHttpServletResponse response =
                postMcp(r -> r, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}");
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void wrongKey_isRejectedWith401() throws Exception {
        MockHttpServletResponse response =
                postMcp(
                        r -> header(r, "X-API-KEY", "not-a-real-key"),
                        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}");
        assertThat(response.getStatus()).isEqualTo(401);
    }

    @Test
    void noOAuthMetadataInApiKeyMode() throws Exception {
        MockHttpServletResponse response =
                server.send(
                        new MockHttpServletRequest("GET", "/.well-known/oauth-protected-resource"));
        assertThat(response.getStatus()).isNotEqualTo(200);
    }

    private static MockHttpServletRequest header(
            MockHttpServletRequest request, String name, String value) {
        request.addHeader(name, value);
        return request;
    }

    private MockHttpServletResponse postMcp(
            UnaryOperator<MockHttpServletRequest> headers, String body) throws Exception {
        return server.send(headers.apply(ServletHarness.json("POST", "/mcp", body)));
    }
}
