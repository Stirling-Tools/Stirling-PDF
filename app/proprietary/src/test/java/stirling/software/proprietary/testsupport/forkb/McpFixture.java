package stirling.software.proprietary.testsupport.forkb;

import static org.mockito.Mockito.mock;

import java.util.List;
import java.util.Map;

import stirling.software.common.configuration.Conditions;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.mcp.McpAnalytics;
import stirling.software.proprietary.mcp.McpServerController;
import stirling.software.proprietary.mcp.McpWidget;
import stirling.software.proprietary.mcp.catalog.McpToolCatalog;
import stirling.software.proprietary.mcp.tools.DescribeOperationTool;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** The real MCP resource behind {@code POST /mcp}, as the security chain hands requests to it. */
public final class McpFixture {

    private McpFixture() {}

    /**
     * {@code mcp.enabled=true} in MicroProfile Config, which McpSecurityConfig's condition reads.
     */
    public static TestConfig enabled() {
        TestConfig config = TestConfig.with(Map.of("mcp.enabled", "true"));
        Conditions.reset();
        return config;
    }

    public static McpServerController controller(ApplicationProperties props, ObjectMapper mapper) {
        return new McpServerController(
                mapper,
                props,
                List.of(new DescribeOperationTool(mapper, Instances.<McpToolCatalog>of(null))),
                new McpWidget(mapper, props),
                mock(McpAnalytics.class));
    }

    /** Reads the body the filters passed on; unparseable JSON goes to the resource's mapper. */
    public static ServletHarness.Handler endpoint(
            McpServerController controller, ObjectMapper mapper) {
        return (request, response) -> {
            byte[] bytes = request.getInputStream().readAllBytes();
            JsonNode body;
            try {
                body = mapper.readTree(bytes);
            } catch (JacksonException e) {
                ServletHarness.write(response, controller.handleUnreadable(e), mapper);
                return;
            }
            ServletHarness.write(
                    response,
                    controller.handle(body, ServletHarness.jaxrsHeaders(request)),
                    mapper);
        };
    }
}
