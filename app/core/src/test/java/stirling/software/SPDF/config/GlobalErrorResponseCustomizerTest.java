package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.*;

import org.eclipse.microprofile.openapi.OASFactory;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.Operation;
import org.eclipse.microprofile.openapi.models.PathItem;
import org.eclipse.microprofile.openapi.models.Paths;
import org.eclipse.microprofile.openapi.models.responses.APIResponses;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class GlobalErrorResponseCustomizerTest {

    private GlobalErrorResponseCustomizer customizer;

    @BeforeEach
    void setUp() {
        customizer = new GlobalErrorResponseCustomizer();
    }

    @Test
    void customiseAddsErrorResponsesToApiV1PostOperation() {
        OpenAPI openApi = createOpenApiWithOperation("/api/v1/test", "post");
        customizer.filterOpenAPI(openApi);
        APIResponses responses =
                openApi.getPaths().getPathItem("/api/v1/test").getPOST().getResponses();
        assertTrue(responses.hasAPIResponse("400"));
        assertTrue(responses.hasAPIResponse("413"));
        assertTrue(responses.hasAPIResponse("422"));
        assertTrue(responses.hasAPIResponse("500"));
    }

    @Test
    void customiseAddsErrorResponsesToGetOperation() {
        OpenAPI openApi = createOpenApiWithOperation("/api/v1/test", "get");
        customizer.filterOpenAPI(openApi);
        APIResponses responses =
                openApi.getPaths().getPathItem("/api/v1/test").getGET().getResponses();
        assertTrue(responses.hasAPIResponse("400"));
    }

    @Test
    void customiseDoesNotModifyNonApiPaths() {
        OpenAPI openApi = createOpenApiWithOperation("/other/path", "post");
        customizer.filterOpenAPI(openApi);
        APIResponses responses =
                openApi.getPaths().getPathItem("/other/path").getPOST().getResponses();
        assertFalse(responses.hasAPIResponse("400"));
    }

    @Test
    void customiseSkipsNullPaths() {
        OpenAPI openApi = OASFactory.createOpenAPI();
        assertDoesNotThrow(() -> customizer.filterOpenAPI(openApi));
    }

    @Test
    void customiseDoesNotOverwriteExistingErrorResponses() {
        OpenAPI openApi = createOpenApiWithOperation("/api/v1/test", "post");
        openApi.getPaths()
                .getPathItem("/api/v1/test")
                .getPOST()
                .getResponses()
                .addAPIResponse("400", OASFactory.createAPIResponse().description("Custom 400"));
        customizer.filterOpenAPI(openApi);
        assertEquals(
                "Custom 400",
                openApi.getPaths()
                        .getPathItem("/api/v1/test")
                        .getPOST()
                        .getResponses()
                        .getAPIResponse("400")
                        .getDescription());
    }

    @Test
    void customiseHandlesPutPatchDelete() {
        OpenAPI openApi = OASFactory.createOpenAPI();
        Paths paths = OASFactory.createPaths();
        PathItem pathItem = OASFactory.createPathItem();

        Operation put = OASFactory.createOperation().responses(OASFactory.createAPIResponses());
        pathItem.setPUT(put);

        Operation patch = OASFactory.createOperation().responses(OASFactory.createAPIResponses());
        pathItem.setPATCH(patch);

        Operation delete = OASFactory.createOperation().responses(OASFactory.createAPIResponses());
        pathItem.setDELETE(delete);

        paths.addPathItem("/api/v1/resource", pathItem);
        openApi.setPaths(paths);

        customizer.filterOpenAPI(openApi);

        assertTrue(put.getResponses().hasAPIResponse("400"));
        assertTrue(patch.getResponses().hasAPIResponse("413"));
        assertTrue(delete.getResponses().hasAPIResponse("500"));
    }

    @Test
    void customiseSkipsOperationWithNullResponses() {
        OpenAPI openApi = OASFactory.createOpenAPI();
        Paths paths = OASFactory.createPaths();
        PathItem pathItem = OASFactory.createPathItem();
        // responses is null
        pathItem.setPOST(OASFactory.createOperation());
        paths.addPathItem("/api/v1/test", pathItem);
        openApi.setPaths(paths);
        assertDoesNotThrow(() -> customizer.filterOpenAPI(openApi));
    }

    @Test
    void errorResponseDescriptionsAreCorrect() {
        OpenAPI openApi = createOpenApiWithOperation("/api/v1/test", "post");
        customizer.filterOpenAPI(openApi);
        APIResponses responses =
                openApi.getPaths().getPathItem("/api/v1/test").getPOST().getResponses();
        assertTrue(responses.getAPIResponse("400").getDescription().contains("Bad request"));
        assertTrue(responses.getAPIResponse("413").getDescription().contains("Payload too large"));
        assertTrue(
                responses.getAPIResponse("422").getDescription().contains("Unprocessable entity"));
        assertTrue(
                responses.getAPIResponse("500").getDescription().contains("Internal server error"));
    }

    private OpenAPI createOpenApiWithOperation(String path, String method) {
        OpenAPI openApi = OASFactory.createOpenAPI();
        Paths paths = OASFactory.createPaths();
        PathItem pathItem = OASFactory.createPathItem();
        Operation operation =
                OASFactory.createOperation().responses(OASFactory.createAPIResponses());
        switch (method) {
            case "post" -> pathItem.setPOST(operation);
            case "get" -> pathItem.setGET(operation);
            case "put" -> pathItem.setPUT(operation);
            case "delete" -> pathItem.setDELETE(operation);
        }
        paths.addPathItem(path, pathItem);
        openApi.setPaths(paths);
        return openApi;
    }
}
