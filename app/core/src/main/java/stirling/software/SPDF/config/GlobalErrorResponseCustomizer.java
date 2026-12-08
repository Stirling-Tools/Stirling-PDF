package stirling.software.SPDF.config;

import java.util.Map;

import org.eclipse.microprofile.openapi.OASFactory;
import org.eclipse.microprofile.openapi.OASFilter;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.Operation;
import org.eclipse.microprofile.openapi.models.PathItem;
import org.eclipse.microprofile.openapi.models.media.Schema;
import org.eclipse.microprofile.openapi.models.media.Schema.SchemaType;
import org.eclipse.microprofile.openapi.models.responses.APIResponse;

/**
 * Global OpenAPI customizer that adds standard error responses (400, 413, 422, 500) to all API
 * operations under /api/v1/** paths.
 */
public class GlobalErrorResponseCustomizer implements OASFilter {

    @Override
    public void filterOpenAPI(OpenAPI openApi) {
        if (openApi.getPaths() == null) {
            return;
        }

        openApi.getPaths()
                .getPathItems()
                .forEach(
                        (path, pathItem) -> {
                            if (path.startsWith("/api/v1/")) {
                                addErrorResponsesToPathItem(pathItem);
                            }
                        });
    }

    private void addErrorResponsesToPathItem(PathItem pathItem) {
        if (pathItem.getPOST() != null) {
            addStandardErrorResponses(pathItem.getPOST());
        }
        if (pathItem.getPUT() != null) {
            addStandardErrorResponses(pathItem.getPUT());
        }
        if (pathItem.getPATCH() != null) {
            addStandardErrorResponses(pathItem.getPATCH());
        }
        if (pathItem.getDELETE() != null) {
            addStandardErrorResponses(pathItem.getDELETE());
        }
        if (pathItem.getGET() != null) {
            addStandardErrorResponses(pathItem.getGET());
        }
    }

    private void addStandardErrorResponses(Operation operation) {
        var responses = operation.getResponses();
        if (responses == null) {
            return;
        }

        // Only add error responses if they don't already exist
        if (!responses.hasAPIResponse("400")) {
            responses.addAPIResponse("400", create400Response());
        }
        if (!responses.hasAPIResponse("413")) {
            responses.addAPIResponse("413", create413Response());
        }
        if (!responses.hasAPIResponse("422")) {
            responses.addAPIResponse("422", create422Response());
        }
        if (!responses.hasAPIResponse("500")) {
            responses.addAPIResponse("500", create500Response());
        }
    }

    private APIResponse create400Response() {
        return OASFactory.createAPIResponse()
                .description(
                        "Bad request - Invalid input parameters, unsupported format, or corrupted file")
                .content(
                        OASFactory.createContent()
                                .addMediaType(
                                        "application/json",
                                        OASFactory.createMediaType()
                                                .schema(
                                                        createErrorSchema(
                                                                400,
                                                                "Invalid input parameters or corrupted file",
                                                                "/api/v1/example/endpoint"))
                                                .example(
                                                        createErrorExample(
                                                                400,
                                                                "Invalid input parameters or corrupted file",
                                                                "/api/v1/example/endpoint"))));
    }

    private APIResponse create413Response() {
        return OASFactory.createAPIResponse()
                .description("Payload too large - File exceeds maximum allowed size")
                .content(
                        OASFactory.createContent()
                                .addMediaType(
                                        "application/json",
                                        OASFactory.createMediaType()
                                                .schema(
                                                        createErrorSchema(
                                                                413,
                                                                "File size exceeds maximum allowed limit",
                                                                "/api/v1/example/endpoint"))
                                                .example(
                                                        createErrorExample(
                                                                413,
                                                                "File size exceeds maximum allowed limit",
                                                                "/api/v1/example/endpoint"))));
    }

    private APIResponse create422Response() {
        return OASFactory.createAPIResponse()
                .description("Unprocessable entity - File is valid but cannot be processed")
                .content(
                        OASFactory.createContent()
                                .addMediaType(
                                        "application/json",
                                        OASFactory.createMediaType()
                                                .schema(
                                                        createErrorSchema(
                                                                422,
                                                                "File is valid but cannot be processed",
                                                                "/api/v1/example/endpoint"))
                                                .example(
                                                        createErrorExample(
                                                                422,
                                                                "File is valid but cannot be processed",
                                                                "/api/v1/example/endpoint"))));
    }

    private APIResponse create500Response() {
        return OASFactory.createAPIResponse()
                .description("Internal server error - Unexpected error during processing")
                .content(
                        OASFactory.createContent()
                                .addMediaType(
                                        "application/json",
                                        OASFactory.createMediaType()
                                                .schema(
                                                        createErrorSchema(
                                                                500,
                                                                "Unexpected error during processing",
                                                                "/api/v1/example/endpoint"))
                                                .example(
                                                        createErrorExample(
                                                                500,
                                                                "Unexpected error during processing",
                                                                "/api/v1/example/endpoint"))));
    }

    private Schema createErrorSchema(int status, String message, String path) {
        return OASFactory.createSchema()
                .addType(SchemaType.OBJECT)
                .addProperty("status", typed(SchemaType.INTEGER).example(status))
                .addProperty("error", typed(SchemaType.STRING).example(getErrorType(status)))
                .addProperty("message", typed(SchemaType.STRING).example(message))
                .addProperty(
                        "timestamp",
                        typed(SchemaType.STRING)
                                .format("date-time")
                                .example("2024-01-15T10:30:00Z"))
                .addProperty("path", typed(SchemaType.STRING).example(path));
    }

    private static Schema typed(SchemaType type) {
        return OASFactory.createSchema().addType(type);
    }

    private Object createErrorExample(int status, String message, String path) {
        return Map.of(
                "status", status,
                "error", getErrorType(status),
                "message", message,
                "timestamp", "2024-01-15T10:30:00Z",
                "path", path);
    }

    private String getErrorType(int status) {
        return switch (status) {
            case 400 -> "Bad Request";
            case 413 -> "Payload Too Large";
            case 422 -> "Unprocessable Entity";
            case 500 -> "Internal Server Error";
            default -> "Error";
        };
    }
}
