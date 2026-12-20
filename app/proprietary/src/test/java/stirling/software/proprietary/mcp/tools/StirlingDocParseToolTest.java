package stirling.software.proprietary.mcp.tools;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import stirling.software.proprietary.mcp.McpCallContext;
import stirling.software.proprietary.mcp.catalog.McpToolCatalog;
import stirling.software.proprietary.mcp.catalog.OperationCategory;
import stirling.software.proprietary.mcp.catalog.OperationMeta;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** DocParse operations are discoverable and callable through the MCP category tool. */
class StirlingDocParseToolTest {

    private final ObjectMapper mapper = new ObjectMapper();

    private OperationMeta ingestOp() {
        return new OperationMeta(
                "docparse-ingest",
                OperationCategory.DOCPARSE,
                "Parse and index a document",
                mapper.createObjectNode(),
                "mcp.tools.write",
                OperationMeta.Target.JAVA_ENDPOINT,
                "/api/v1/docparse/ingest",
                null);
    }

    private StirlingDocParseTool toolWith(List<OperationMeta> ops, McpOperationExecutor executor) {
        McpToolCatalog catalog = mock(McpToolCatalog.class);
        when(catalog.enabledOps(OperationCategory.DOCPARSE)).thenReturn(ops);
        for (OperationMeta op : ops) {
            when(catalog.findByOperationId(op.id())).thenReturn(Optional.of(op));
        }
        @SuppressWarnings("unchecked")
        ObjectProvider<McpToolCatalog> catalogProvider = mock(ObjectProvider.class);
        when(catalogProvider.getIfAvailable()).thenReturn(catalog);
        @SuppressWarnings("unchecked")
        ObjectProvider<McpOperationExecutor> executorProvider = mock(ObjectProvider.class);
        when(executorProvider.getIfAvailable()).thenReturn(executor);
        return new StirlingDocParseTool(mapper, catalogProvider, executorProvider);
    }

    @Test
    void exposesDocParseOperationsAndCallsTheExecutor() {
        OperationMeta meta = ingestOp();
        McpOperationExecutor executor = mock(McpOperationExecutor.class);
        ObjectNode sentinel = McpResponses.text(mapper, "INGESTED");
        when(executor.execute(any(), any(), any())).thenReturn(sentinel);

        StirlingDocParseTool tool = toolWith(List.of(meta), executor);
        ObjectNode args = mapper.createObjectNode().put("operation", "docparse-ingest");
        McpCallContext context = new McpCallContext("alice", Set.of("mcp.tools.write"), true);

        assertEquals("stirling_docparse", tool.name());
        assertEquals(OperationCategory.DOCPARSE, tool.category());
        assertTrue(tool.available());
        assertEquals(
                "docparse-ingest",
                tool.inputSchema()
                        .path("properties")
                        .path("operation")
                        .path("enum")
                        .get(0)
                        .asText());
        assertEquals(
                "INGESTED", tool.call(args, context).get("content").get(0).get("text").asText());
    }

    @Test
    void hidesItselfWhenTheNamespaceIsDisabledOrEmpty() {
        StirlingDocParseTool tool = toolWith(List.of(), mock(McpOperationExecutor.class));
        assertFalse(tool.available());
    }

    @Test
    void requiresWriteScope() {
        StirlingDocParseTool tool = toolWith(List.of(ingestOp()), mock(McpOperationExecutor.class));
        McpCallContext readOnly = new McpCallContext("alice", Set.of("mcp.tools.read"), true);
        ObjectNode result =
                tool.call(mapper.createObjectNode().put("operation", "docparse-ingest"), readOnly);
        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(
                result.get("content").get(0).get("text").asText().toLowerCase().contains("scope"));
    }
}
