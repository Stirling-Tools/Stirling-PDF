package stirling.software.proprietary.mcp.catalog;

import stirling.software.common.web.mvc.HandlerMethod;

import tools.jackson.databind.node.ObjectNode;

/** Metadata for one MCP-exposed operation (a Java API endpoint). */
public record OperationMeta(
        String id,
        OperationCategory category,
        String summary,
        ObjectNode paramSchema,
        String requiredScope,
        Target target,
        String endpointPath,
        HandlerMethod handlerMethod) {

    public enum Target {
        JAVA_ENDPOINT
    }
}
