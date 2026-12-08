package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.eclipse.microprofile.openapi.OASFactory;
import org.eclipse.microprofile.openapi.models.Components;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.media.Schema;
import org.eclipse.microprofile.openapi.models.media.Schema.SchemaType;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

@DisplayName("OpenApiConfig")
class OpenApiConfigTest {

    private static OpenAPI build(boolean loginEnabled) {
        OpenAPI openAPI = OASFactory.createOpenAPI();
        OpenApiConfig.customOpenAPI(openAPI, loginEnabled);
        return openAPI;
    }

    @Nested
    @DisplayName("customOpenAPI")
    class CustomOpenAPI {

        @Test
        @DisplayName("builds OpenAPI with title, version and 3.0.3 spec")
        void buildsBaseOpenApi() {
            OpenAPI openAPI = build(false);

            assertThat(openAPI).isNotNull();
            assertThat(openAPI.getOpenapi()).isEqualTo("3.0.3");
            assertThat(openAPI.getInfo()).isNotNull();
            assertThat(openAPI.getInfo().getTitle()).isEqualTo("Stirling PDF API");
            // Version falls back to 1.0.0 when no implementation version on the package.
            assertThat(openAPI.getInfo().getVersion()).isNotBlank();
        }

        @Test
        @DisplayName("sets license, contact and terms of service")
        void setsLicenseAndContact() {
            OpenAPI openAPI = build(false);

            assertThat(openAPI.getInfo().getLicense()).isNotNull();
            assertThat(openAPI.getInfo().getLicense().getName()).contains("MIT");
            assertThat(openAPI.getInfo().getTermsOfService())
                    .isEqualTo("https://www.stirling.com/terms-conditions");
            assertThat(openAPI.getInfo().getContact()).isNotNull();
            assertThat(openAPI.getInfo().getContact().getEmail())
                    .isEqualTo("contact@stirlingpdf.com");
        }

        @Test
        @DisplayName("registers the global AI tag")
        void registersAiTag() {
            OpenAPI openAPI = build(false);

            assertThat(openAPI.getTags()).isNotNull();
            assertThat(openAPI.getTags())
                    .anySatisfy(tag -> assertThat(tag.getName()).isEqualTo("AI"));
        }

        @Test
        @DisplayName("adds a server item and an ErrorResponse schema")
        void addsServerAndErrorSchema() {
            OpenAPI openAPI = build(false);

            assertThat(openAPI.getServers()).isNotEmpty();
            assertThat(openAPI.getServers().get(0).getUrl()).isNotBlank();

            Components components = openAPI.getComponents();
            assertThat(components).isNotNull();
            assertThat(components.getSchemas()).containsKey("ErrorResponse");
            Schema errorSchema = components.getSchemas().get("ErrorResponse");
            assertThat(errorSchema.getProperties())
                    .containsKeys("timestamp", "status", "error", "message", "path");
        }

        @Test
        @DisplayName("uses relative server URL when SWAGGER_SERVER_URL env var is absent")
        void usesRelativeServerWhenEnvAbsent() {
            // The test JVM does not set SWAGGER_SERVER_URL so the relative branch runs.
            if (System.getenv("SWAGGER_SERVER_URL") == null) {
                OpenAPI openAPI = build(false);
                assertThat(openAPI.getServers().get(0).getUrl()).isEqualTo("/");
                assertThat(openAPI.getServers().get(0).getDescription())
                        .isEqualTo("Current Server");
            }
        }

        @Test
        @DisplayName("omits API-key security scheme when login is disabled")
        void noSecuritySchemeWhenLoginDisabled() {
            OpenAPI openAPI = build(false);

            assertThat(openAPI.getComponents().getSecuritySchemes()).isNullOrEmpty();
            assertThat(openAPI.getSecurity()).isNullOrEmpty();
        }

        @Test
        @DisplayName("adds API-key security scheme when login is enabled")
        void addsSecuritySchemeWhenLoginEnabled() {
            OpenAPI openAPI = build(true);

            assertThat(openAPI.getComponents().getSecuritySchemes()).containsKey("apiKey");
            assertThat(openAPI.getSecurity()).isNotEmpty();
            assertThat(openAPI.getSecurity().get(0).hasScheme("apiKey")).isTrue();
        }
    }

    @Nested
    @DisplayName("pdfFileOneOf")
    class PdfFileOneOfCustomizer {

        @Test
        @DisplayName("replaces PDFFile schema with a oneOf and registers upload/ref shapes")
        void replacesPdfFileSchema() {
            // Seed an OpenAPI with an existing PDFFile schema to be replaced.
            OpenAPI openApi = OASFactory.createOpenAPI().components(OASFactory.createComponents());
            openApi.getComponents()
                    .addSchema("PDFFile", OASFactory.createSchema().addType(SchemaType.STRING));

            OpenApiConfig.pdfFileOneOf(openApi);

            var schemas = openApi.getComponents().getSchemas();
            assertThat(schemas).containsKeys("PDFFileUpload", "PDFFileRef", "PDFFile");
            assertThat(schemas.get("PDFFile").getOneOf()).hasSize(2);
            assertThat(schemas.get("PDFFileUpload").getRequired()).contains("fileInput");
            assertThat(schemas.get("PDFFileRef").getRequired()).contains("fileId");
        }
    }
}
