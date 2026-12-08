package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

import java.util.List;

import org.eclipse.microprofile.openapi.OASFactory;
import org.eclipse.microprofile.openapi.OASFilter;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.Paths;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;

import io.quarkus.arc.Arc;
import io.quarkus.arc.ArcContainer;
import io.quarkus.arc.InstanceHandle;

import stirling.software.common.model.ApplicationProperties;

@DisplayName("SpringDocConfig")
class SpringDocConfigTest {

    private static final List<String> SAMPLE_PATHS =
            List.of(
                    "/api/v1/general/merge-pdfs",
                    "/api/v1/admin/settings",
                    "/api/v1/auth/login",
                    "/api/v1/ui-data/home",
                    "/api/v1/info/status",
                    "/api/v1/general/job/{jobId}");

    // Runs a group filter against a document holding every sample path.
    @SuppressWarnings("unchecked")
    private static OpenAPI apply(OASFilter filter) {
        Paths paths = OASFactory.createPaths();
        for (String path : SAMPLE_PATHS) {
            paths.addPathItem(
                    path,
                    OASFactory.createPathItem()
                            .GET(
                                    OASFactory.createOperation()
                                            .responses(OASFactory.createAPIResponses())));
        }
        OpenAPI openApi = OASFactory.createOpenAPI().info(OASFactory.createInfo()).paths(paths);
        // OpenApiConfig looks ApplicationProperties up in ArC; none available means login off
        InstanceHandle<ApplicationProperties> none = mock(InstanceHandle.class);
        when(none.isAvailable()).thenReturn(false);
        ArcContainer container = mock(ArcContainer.class);
        when(container.instance(ApplicationProperties.class)).thenReturn(none);
        try (MockedStatic<Arc> arc = mockStatic(Arc.class)) {
            arc.when(Arc::container).thenReturn(container);
            filter.filterOpenAPI(openApi);
        }
        return openApi;
    }

    @Nested
    @DisplayName("pdfProcessingApi")
    class PdfProcessingApi {

        @Test
        @DisplayName("builds the file-processing group with match and exclude paths")
        void buildsGroup() {
            assertThat(SpringDocConfig.PROCESSING_EXCLUDES)
                    .contains("/api/v1/admin/**", "/api/v1/auth/**");

            OpenAPI openApi = apply(new SpringDocConfig.FileProcessingApi());

            assertThat(openApi.getPaths().getPathItems().keySet())
                    .containsExactly("/api/v1/general/merge-pdfs");
            // The PDFFile oneOf schemas are registered for the processing group
            assertThat(openApi.getComponents().getSchemas())
                    .containsKeys("PDFFile", "PDFFileUpload", "PDFFileRef");
        }

        @Test
        @DisplayName("info customizer sets the processing title and description")
        void infoCustomizerSetsTitle() {
            OpenAPI openApi = apply(new SpringDocConfig.FileProcessingApi());

            assertThat(openApi.getInfo().getTitle()).isEqualTo("Stirling PDF - Processing API");
            assertThat(openApi.getInfo().getDescription()).contains("PDF");
        }
    }

    @Nested
    @DisplayName("adminApi")
    class AdminApi {

        @Test
        @DisplayName("builds the management group with admin/user/auth paths")
        void buildsGroup() {
            assertThat(SpringDocConfig.MANAGEMENT_PATHS)
                    .contains("/api/v1/admin/**", "/api/v1/user/**", "/api/v1/auth/**");

            OpenAPI openApi = apply(new SpringDocConfig.ManagementApi());

            assertThat(openApi.getPaths().getPathItems().keySet())
                    .containsExactlyInAnyOrder("/api/v1/admin/settings", "/api/v1/auth/login");
        }

        @Test
        @DisplayName("info customizer sets the management title")
        void infoCustomizerSetsTitle() {
            OpenAPI openApi = apply(new SpringDocConfig.ManagementApi());

            assertThat(openApi.getInfo().getTitle()).isEqualTo("Stirling PDF - Management API");
            assertThat(openApi.getInfo().getDescription()).isNotBlank();
        }
    }

    @Nested
    @DisplayName("systemApi")
    class SystemApi {

        @Test
        @DisplayName("builds the system group with ui-data/info paths")
        void buildsGroup() {
            assertThat(SpringDocConfig.SYSTEM_PATHS)
                    .contains("/api/v1/ui-data/**", "/api/v1/info/**", "/api/v1/general/job/**");

            OpenAPI openApi = apply(new SpringDocConfig.SystemApi());

            assertThat(openApi.getPaths().getPathItems().keySet())
                    .containsExactlyInAnyOrder(
                            "/api/v1/ui-data/home",
                            "/api/v1/info/status",
                            "/api/v1/general/job/{jobId}");
        }

        @Test
        @DisplayName("info customizer sets the system title")
        void infoCustomizerSetsTitle() {
            OpenAPI openApi = apply(new SpringDocConfig.SystemApi());

            assertThat(openApi.getInfo().getTitle()).isEqualTo("Stirling PDF - System API");
            assertThat(openApi.getInfo().getDescription()).isNotBlank();
        }
    }
}
