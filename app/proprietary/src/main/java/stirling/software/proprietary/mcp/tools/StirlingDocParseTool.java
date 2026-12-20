package stirling.software.proprietary.mcp.tools;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import stirling.software.proprietary.mcp.catalog.McpToolCatalog;
import stirling.software.proprietary.mcp.catalog.OperationCategory;

import tools.jackson.databind.ObjectMapper;

/** Exposes the {@code /api/v1/docparse/*} ingestion namespace to MCP clients. */
@Component
@ConditionalOnProperty(name = "mcp.enabled", havingValue = "true")
public class StirlingDocParseTool extends AbstractCategoryTool {

    public StirlingDocParseTool(
            ObjectMapper mapper,
            ObjectProvider<McpToolCatalog> catalog,
            ObjectProvider<McpOperationExecutor> executor) {
        super(mapper, catalog, executor);
    }

    @Override
    public String name() {
        return "stirling_docparse";
    }

    @Override
    public String title() {
        return "Parse and ingest documents";
    }

    @Override
    public boolean available() {
        return !enabledOperations().isEmpty();
    }

    @Override
    protected OperationCategory category() {
        return OperationCategory.DOCPARSE;
    }

    @Override
    public String description() {
        return "Parse a PDF into layout-aware Markdown, optionally split it into page-attributed"
                + " chunks, embed and index it in the knowledge base, and export the original,"
                + " Markdown or chunk JSONL. Each operation lists its parameters in the"
                + " 'operation' field.";
    }
}
