package stirling.software.proprietary.mcp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import stirling.software.common.configuration.Conditions;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.web.CorsConfigurationSource;
import stirling.software.proprietary.mcp.oauth.McpOAuthService;
import stirling.software.proprietary.mcp.oauth.McpTokenMinter;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.testsupport.MockEnvironment;
import stirling.software.proprietary.testsupport.forkb.Instances;
import stirling.software.proprietary.testsupport.forkb.McpFixture;
import stirling.software.proprietary.testsupport.forkb.ServletHarness;
import stirling.software.proprietary.testsupport.forkb.TestConfig;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

/**
 * Regression test for the protected-resource metadata when {@code mcp.scopes-enabled=false} (the
 * SaaS/Supabase setup, where the IdP cannot mint {@code mcp.tools.*} scopes). Advertising scopes
 * the authorization server can't issue makes spec-compliant MCP clients request them and get
 * bounced with {@code invalid_request}, so the metadata must omit them when scopes are not
 * enforced.
 */
class McpScopeMetadataDisabledTest {

    private static final String ISSUER = "https://test-issuer.example.com";
    private static final String RESOURCE_ID = "http://localhost/mcp";

    // McpSecurityConfig's @ConditionalOnProperty("mcp.enabled") reads config, not the properties
    // bean.
    private TestConfig config;
    private ServletHarness server;

    @BeforeEach
    void start() {
        config = McpFixture.enabled();
        ApplicationProperties props = new ApplicationProperties();
        props.getMcp().setEnabled(true);
        props.getMcp().setScopesEnabled(false);
        props.getMcp().getAuth().setIssuerUri(ISSUER);
        // No JWKS fetch happens for the permitAll metadata endpoint, so a placeholder is fine.
        props.getMcp().getAuth().setJwksUri(ISSUER + "/jwks");
        props.getMcp().getAuth().setResourceId(RESOURCE_ID);
        props.getAutomaticallyGenerated().setAppVersion("test");
        server =
                new ServletHarness(
                        new McpSecurityConfig(
                                props,
                                mock(UserService.class),
                                Instances.<CorsConfigurationSource>of(null),
                                Instances.<McpTokenMinter>of(null),
                                Instances.<McpOAuthService>of(null),
                                new MockEnvironment()));
    }

    @AfterEach
    void stop() {
        config.close();
        Conditions.reset();
    }

    @Test
    void metadata_omitsToolScopes_whenScopesDisabled() throws Exception {
        String body = getMetadata("/.well-known/oauth-protected-resource");
        assertThat(body).contains(RESOURCE_ID);
        assertThat(body).contains(ISSUER);
        assertThat(body).doesNotContain("mcp.tools.read");
        assertThat(body).doesNotContain("mcp.tools.write");
    }

    @Test
    void pathInsertedMetadata_omitsToolScopes_whenScopesDisabled() throws Exception {
        String body = getMetadata("/.well-known/oauth-protected-resource/mcp");
        assertThat(body).contains(RESOURCE_ID);
        assertThat(body).contains("authorization_servers");
        assertThat(body).doesNotContain("mcp.tools.read");
        assertThat(body).doesNotContain("mcp.tools.write");
    }

    private String getMetadata(String path) throws Exception {
        MockHttpServletResponse response = server.send(new MockHttpServletRequest("GET", path));
        assertThat(response.getStatus()).isEqualTo(200);
        return response.getContentAsString();
    }
}
