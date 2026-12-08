package stirling.software.proprietary.mcp.oauth;

import io.quarkus.arc.properties.UnlessBuildProperty;

import stirling.software.common.annotations.AllNestedConditions;
import stirling.software.common.annotations.ConditionalOnProperty;

/** Matches only when MCP is on, {@code mcp.auth.mode=builtin}, and this is not SaaS. */
public class McpBuiltinModeCondition extends AllNestedConditions {

    public McpBuiltinModeCondition() {
        super(ConfigurationPhase.REGISTER_BEAN);
    }

    @ConditionalOnProperty(name = "mcp.enabled", havingValue = "true")
    static class McpEnabled {}

    @ConditionalOnProperty(name = "mcp.auth.mode", havingValue = "builtin")
    static class BuiltinMode {}

    // SaaS signs users in with Supabase; a second authorization server there is never wanted.
    @UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
    static class NotSaas {}
}
