package stirling.software.SPDF.config;

import java.util.List;

import org.eclipse.microprofile.openapi.OASFactory;
import org.eclipse.microprofile.openapi.OASFilter;
import org.eclipse.microprofile.openapi.models.Components;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.info.Info;
import org.eclipse.microprofile.openapi.models.media.Schema;
import org.eclipse.microprofile.openapi.models.media.Schema.SchemaType;
import org.eclipse.microprofile.openapi.models.security.SecurityScheme;

import io.quarkus.arc.Arc;
import io.quarkus.smallrye.openapi.OpenApiFilter;

import stirling.software.common.model.ApplicationProperties;

/** Base document (springdoc's customOpenAPI bean) plus the global error responses. */
@OpenApiFilter(
        stages = OpenApiFilter.RunStage.RUNTIME_STARTUP,
        documentNames = OpenApiFilter.DEFAULT_DOCUMENT_NAME)
public class OpenApiConfig implements OASFilter {

    private static final String DEFAULT_TITLE = "Stirling PDF API";
    private static final String DEFAULT_DESCRIPTION =
            "API documentation for all Server-Side processing.\n"
                    + "Please note some functionality might be UI only and missing from here.";

    @Override
    public void filterOpenAPI(OpenAPI openAPI) {
        customOpenAPI(openAPI, loginEnabled());
        new GlobalErrorResponseCustomizer().filterOpenAPI(openAPI);
    }

    private static boolean loginEnabled() {
        var handle = Arc.container().instance(ApplicationProperties.class);
        return handle.isAvailable() && handle.get().getSecurity().isEnableLogin();
    }

    static void customOpenAPI(OpenAPI openAPI, boolean loginEnabled) {
        String version = OpenApiConfig.class.getPackage().getImplementationVersion();
        if (version == null) {
            // default version if all else fails
            version = "1.0.0";
        }
        Info info =
                OASFactory.createInfo()
                        .title(DEFAULT_TITLE)
                        .version(version)
                        .license(
                                OASFactory.createLicense()
                                        .name("Open-Core - MIT Licensed")
                                        .url(
                                                "https://raw.githubusercontent.com/Stirling-Tools/Stirling-PDF/refs/heads/main/LICENSE"))
                        .termsOfService("https://www.stirling.com/terms-conditions")
                        .contact(
                                OASFactory.createContact()
                                        .name("Stirling Software")
                                        .url("https://www.stirlingpdf.com")
                                        .email("contact@stirlingpdf.com"))
                        .description(DEFAULT_DESCRIPTION);
        openAPI.info(info).openapi("3.0.3");

        // Single global "AI" tag, ready for when the @Hidden AI controllers are unhidden
        if (openAPI.getTags() == null
                || openAPI.getTags().stream().noneMatch(t -> "AI".equals(t.getName()))) {
            openAPI.addTag(
                    OASFactory.createTag()
                            .name("AI")
                            .description(
                                    "AI-powered document creation, editing, and assistant endpoints."));
        }

        String swaggerServerUrl = System.getenv("SWAGGER_SERVER_URL");
        if (swaggerServerUrl != null && !swaggerServerUrl.trim().isEmpty()) {
            openAPI.servers(
                    List.of(
                            OASFactory.createServer()
                                    .url(swaggerServerUrl)
                                    .description("API Server")));
        } else {
            // Relative so Swagger uses the browser origin and avoids CORS across ports
            openAPI.servers(
                    List.of(OASFactory.createServer().url("/").description("Current Server")));
        }

        Schema errorResponseSchema =
                OASFactory.createSchema()
                        .addType(SchemaType.OBJECT)
                        .addProperty(
                                "timestamp",
                                OASFactory.createSchema()
                                        .addType(SchemaType.STRING)
                                        .format("date-time")
                                        .description("Error timestamp"))
                        .addProperty(
                                "status",
                                OASFactory.createSchema()
                                        .addType(SchemaType.INTEGER)
                                        .description("HTTP status code"))
                        .addProperty(
                                "error",
                                OASFactory.createSchema()
                                        .addType(SchemaType.STRING)
                                        .description("Error type"))
                        .addProperty(
                                "message",
                                OASFactory.createSchema()
                                        .addType(SchemaType.STRING)
                                        .description("Error message"))
                        .addProperty(
                                "path",
                                OASFactory.createSchema()
                                        .addType(SchemaType.STRING)
                                        .description("Request path"))
                        .description("Standard error response format");

        Components components = openAPI.getComponents();
        if (components == null) {
            components = OASFactory.createComponents();
            openAPI.components(components);
        }
        components.addSchema("ErrorResponse", errorResponseSchema);

        if (loginEnabled) {
            components.addSecurityScheme(
                    "apiKey",
                    OASFactory.createSecurityScheme()
                            .type(SecurityScheme.Type.APIKEY)
                            .in(SecurityScheme.In.HEADER)
                            .name("X-API-KEY"));
            openAPI.addSecurityRequirement(
                    OASFactory.createSecurityRequirement().addScheme("apiKey"));
        }
    }

    /** Replaces PDFFile with a oneOf of an upload or a server-side file id. */
    static void pdfFileOneOf(OpenAPI openApi) {
        Components components = openApi.getComponents();
        if (components == null) {
            components = OASFactory.createComponents();
            openApi.components(components);
        }
        Schema upload =
                OASFactory.createSchema()
                        .addType(SchemaType.OBJECT)
                        .title("PDFFileUpload")
                        .description("Upload a PDF file")
                        .addProperty(
                                "fileInput",
                                OASFactory.createSchema()
                                        .addType(SchemaType.STRING)
                                        .format("binary"))
                        .addRequired("fileInput");
        Schema ref =
                OASFactory.createSchema()
                        .addType(SchemaType.OBJECT)
                        .title("PDFFileRef")
                        .description("Reference a server-side file")
                        .addProperty(
                                "fileId",
                                OASFactory.createSchema()
                                        .addType(SchemaType.STRING)
                                        .example("a1b2c3d4-5678-90ab-cdef-ghijklmnopqr"))
                        .addRequired("fileId");
        components.addSchema("PDFFileUpload", upload);
        components.addSchema("PDFFileRef", ref);
        components.addSchema(
                "PDFFile",
                OASFactory.createSchema()
                        .oneOf(
                                List.of(
                                        OASFactory.createSchema()
                                                .ref("#/components/schemas/PDFFileUpload"),
                                        OASFactory.createSchema()
                                                .ref("#/components/schemas/PDFFileRef")))
                        .description("Either upload a file or provide a server-side file ID"));
    }
}
