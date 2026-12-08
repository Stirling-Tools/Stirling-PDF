package stirling.software.SPDF.config;

import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.eclipse.microprofile.openapi.OASFilter;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.Operation;
import org.eclipse.microprofile.openapi.models.PathItem;
import org.eclipse.microprofile.openapi.models.media.Content;
import org.eclipse.microprofile.openapi.models.media.Schema;
import org.eclipse.microprofile.openapi.models.parameters.Parameter;
import org.eclipse.microprofile.openapi.models.responses.APIResponse;

import io.quarkus.smallrye.openapi.OpenApiFilter;

/**
 * springdoc's GroupedOpenApi beans as named SmallRye documents served under {@code
 * /v1/api-docs/<group>}: each gets the base document, then keeps only its paths.
 */
public final class SpringDocConfig {

    static final List<String> PROCESSING_EXCLUDES =
            List.of(
                    "/api/v1/admin/**",
                    "/api/v1/user/**",
                    "/api/v1/settings/**",
                    "/api/v1/team/**",
                    "/api/v1/auth/**",
                    "/api/v1/invite/**",
                    "/api/v1/audit/**",
                    "/api/v1/ui-data/**",
                    "/api/v1/proprietary/ui-data/**",
                    "/api/v1/info/**",
                    "/api/v1/general/job/**",
                    "/api/v1/general/files/**",
                    "/api/v1/general/signatures/**",
                    "/api/v1/database/**",
                    "/api/v1/storage/**",
                    "/api/v1/proprietary/signatures/**",
                    "/api/v1/workflow/participant/**",
                    "/api/v1/security/cert-sign/sessions",
                    "/api/v1/security/cert-sign/sessions/**",
                    "/api/v1/security/cert-sign/sign-requests",
                    "/api/v1/security/cert-sign/sign-requests/**",
                    "/api/v1/security/cert-sign/validate-certificate");

    static final List<String> MANAGEMENT_PATHS =
            List.of(
                    "/api/v1/admin/**",
                    "/api/v1/user/**",
                    "/api/v1/settings/**",
                    "/api/v1/team/**",
                    "/api/v1/auth/**",
                    "/api/v1/invite/**",
                    "/api/v1/audit/**",
                    "/api/v1/database/**",
                    "/api/v1/storage/**",
                    "/api/v1/proprietary/signatures/**",
                    "/api/v1/workflow/participant/**",
                    "/api/v1/security/cert-sign/sessions",
                    "/api/v1/security/cert-sign/sessions/**",
                    "/api/v1/security/cert-sign/sign-requests",
                    "/api/v1/security/cert-sign/sign-requests/**",
                    "/api/v1/security/cert-sign/validate-certificate");

    static final List<String> SYSTEM_PATHS =
            List.of(
                    "/api/v1/ui-data/**",
                    "/api/v1/proprietary/ui-data/**",
                    "/api/v1/info/**",
                    "/api/v1/general/job/**",
                    "/api/v1/general/files/**",
                    "/api/v1/general/signatures/**");

    // Schemas the base document adds; kept even when no group operation references them
    private static final Set<String> BASE_SCHEMAS =
            Set.of("ErrorResponse", "PDFFile", "PDFFileUpload", "PDFFileRef");
    private static final String SCHEMA_REF = "#/components/schemas/";

    private SpringDocConfig() {}

    @OpenApiFilter(
            stages = OpenApiFilter.RunStage.RUNTIME_STARTUP,
            documentNames = "file-processing")
    public static class FileProcessingApi implements OASFilter {
        @Override
        public void filterOpenAPI(OpenAPI openAPI) {
            new OpenApiConfig().filterOpenAPI(openAPI);
            retainPaths(openAPI, List.of("/api/v1/**"), PROCESSING_EXCLUDES);
            OpenApiConfig.pdfFileOneOf(openAPI);
            openAPI.getInfo()
                    .title("Stirling PDF - Processing API")
                    .description(
                            "APIs for converting, editing, securing, and analysing PDF documents. Use these endpoints to automate common PDF tasks (like split, merge, convert, OCR) and plug them into your own apps and backend jobs.");
        }
    }

    @OpenApiFilter(stages = OpenApiFilter.RunStage.RUNTIME_STARTUP, documentNames = "management")
    public static class ManagementApi implements OASFilter {
        @Override
        public void filterOpenAPI(OpenAPI openAPI) {
            new OpenApiConfig().filterOpenAPI(openAPI);
            retainPaths(openAPI, MANAGEMENT_PATHS, List.of());
            openAPI.getInfo()
                    .title("Stirling PDF - Management API")
                    .description(
                            "Endpoints for authentication, user management, invitations, audit logging, and system configuration.");
        }
    }

    @OpenApiFilter(stages = OpenApiFilter.RunStage.RUNTIME_STARTUP, documentNames = "system")
    public static class SystemApi implements OASFilter {
        @Override
        public void filterOpenAPI(OpenAPI openAPI) {
            new OpenApiConfig().filterOpenAPI(openAPI);
            retainPaths(openAPI, SYSTEM_PATHS, List.of());
            openAPI.getInfo()
                    .title("Stirling PDF - System API")
                    .description(
                            "System information, UI metadata, job status, and file management endpoints.");
        }
    }

    /** springdoc's pathsToMatch/pathsToExclude, then drops schemas nothing references. */
    static void retainPaths(OpenAPI openAPI, List<String> include, List<String> exclude) {
        if (openAPI.getPaths() != null) {
            for (String path : Set.copyOf(openAPI.getPaths().getPathItems().keySet())) {
                boolean keep =
                        include.stream().anyMatch(p -> matches(p, path))
                                && exclude.stream().noneMatch(p -> matches(p, path));
                if (!keep) {
                    openAPI.getPaths().removePathItem(path);
                }
            }
        }
        pruneSchemas(openAPI);
    }

    static boolean matches(String pattern, String path) {
        if (pattern.endsWith("/**")) {
            String prefix = pattern.substring(0, pattern.length() - 3);
            return path.equals(prefix) || path.startsWith(prefix + "/");
        }
        return pattern.equals(path);
    }

    private static void pruneSchemas(OpenAPI openAPI) {
        if (openAPI.getComponents() == null || openAPI.getComponents().getSchemas() == null) {
            return;
        }
        Map<String, Schema> schemas = openAPI.getComponents().getSchemas();
        Set<String> used = new HashSet<>(BASE_SCHEMAS);
        Deque<Schema> pending = new ArrayDeque<>();
        if (openAPI.getPaths() != null) {
            for (PathItem item : openAPI.getPaths().getPathItems().values()) {
                for (Operation op : item.getOperations().values()) {
                    operationSchemas(op, pending);
                }
            }
        }
        BASE_SCHEMAS.forEach(name -> add(schemas.get(name), pending));
        while (!pending.isEmpty()) {
            Schema schema = pending.pop();
            String ref = schema.getRef();
            if (ref != null && ref.startsWith(SCHEMA_REF)) {
                String name = ref.substring(SCHEMA_REF.length());
                if (used.add(name)) {
                    add(schemas.get(name), pending);
                }
            }
            if (schema.getProperties() != null) {
                schema.getProperties().values().forEach(s -> add(s, pending));
            }
            add(schema.getItems(), pending);
            add(schema.getAdditionalPropertiesSchema(), pending);
            add(schema.getNot(), pending);
            for (List<Schema> list :
                    Arrays.asList(schema.getAllOf(), schema.getOneOf(), schema.getAnyOf())) {
                if (list != null) {
                    list.forEach(s -> add(s, pending));
                }
            }
        }
        for (String name : Set.copyOf(schemas.keySet())) {
            if (!used.contains(name)) {
                openAPI.getComponents().removeSchema(name);
            }
        }
    }

    private static void operationSchemas(Operation op, Deque<Schema> pending) {
        if (op.getParameters() != null) {
            for (Parameter p : op.getParameters()) {
                add(p.getSchema(), pending);
                content(p.getContent(), pending);
            }
        }
        if (op.getRequestBody() != null) {
            content(op.getRequestBody().getContent(), pending);
        }
        if (op.getResponses() != null && op.getResponses().getAPIResponses() != null) {
            for (APIResponse r : op.getResponses().getAPIResponses().values()) {
                content(r.getContent(), pending);
            }
        }
    }

    private static void content(Content content, Deque<Schema> pending) {
        if (content != null && content.getMediaTypes() != null) {
            content.getMediaTypes().values().forEach(m -> add(m.getSchema(), pending));
        }
    }

    private static void add(Schema schema, Deque<Schema> pending) {
        if (schema != null) {
            pending.add(schema);
        }
    }
}
