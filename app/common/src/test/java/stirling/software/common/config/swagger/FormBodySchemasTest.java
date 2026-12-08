package stirling.software.common.config.swagger;

import static org.junit.jupiter.api.Assertions.*;

import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

import org.eclipse.microprofile.openapi.OASFactory;
import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.models.OpenAPI;
import org.eclipse.microprofile.openapi.models.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;
import org.junit.jupiter.api.Test;

import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.BeanParam;

class FormBodySchemasTest {

    enum Mode {
        FAST,
        SLOW
    }

    static class Area {
        @org.eclipse.microprofile.openapi.annotations.media.Schema(
                description = "Page",
                required = true)
        private int page;
    }

    static class Base {
        @RestForm
        @org.eclipse.microprofile.openapi.annotations.media.Schema(
                description = "Pages",
                defaultValue = "all")
        private String pageNumbers;

        public String getPageNumbers() {
            return pageNumbers;
        }
    }

    static class Request extends Base {
        @RestForm
        @org.eclipse.microprofile.openapi.annotations.media.Schema(
                description = "Mode",
                enumeration = {"FAST", "SLOW"})
        @NotNull
        private Mode mode;

        @RestForm
        @org.eclipse.microprofile.openapi.annotations.media.Schema(
                description = "Width",
                type = SchemaType.NUMBER)
        private int width;

        @RestForm
        @org.eclipse.microprofile.openapi.annotations.media.Schema(description = "Image")
        private FileUpload image;

        @org.eclipse.microprofile.openapi.annotations.media.Schema(description = "Areas")
        private List<Area> areas;

        @Override
        @org.eclipse.microprofile.openapi.annotations.media.Schema(
                description = "Crop pages",
                defaultValue = "all")
        public String getPageNumbers() {
            return super.getPageNumbers();
        }

        public int getComputed() {
            return 1;
        }
    }

    @SuppressWarnings("unused")
    static class Resource {
        public void plain(@BeanParam Request request) {}

        public void withFile(@RestForm("file") FileUpload file, @BeanParam Request request) {}
    }

    private static Schema prop(Schema type, String name) {
        return type.getProperties().get(name);
    }

    private static OpenAPI spec(String path) {
        Schema inline =
                OASFactory.createSchema()
                        .addType(Schema.SchemaType.OBJECT)
                        .addProperty(
                                "file",
                                OASFactory.createSchema()
                                        .addType(Schema.SchemaType.STRING)
                                        .format("binary"))
                        .addProperty(
                                "pageNumbers",
                                OASFactory.createSchema().addType(Schema.SchemaType.STRING))
                        .addProperty(
                                "mode",
                                OASFactory.createSchema()
                                        .addAllOf(
                                                OASFactory.createSchema()
                                                        .ref("#/components/schemas/Mode")))
                        .addProperty(
                                "width",
                                OASFactory.createSchema()
                                        .addType(Schema.SchemaType.INTEGER)
                                        .format("int32"))
                        .addProperty(
                                "image",
                                OASFactory.createSchema()
                                        .addType(Schema.SchemaType.STRING)
                                        .format("binary")
                                        .description("Image"));
        OpenAPI openAPI = OASFactory.createOpenAPI();
        openAPI.components(
                OASFactory.createComponents()
                        .addSchema(
                                "Mode",
                                OASFactory.createSchema()
                                        .addType(Schema.SchemaType.STRING)
                                        .enumeration(List.of("FAST", "SLOW"))));
        openAPI.paths(
                OASFactory.createPaths()
                        .addPathItem(
                                path,
                                OASFactory.createPathItem()
                                        .POST(
                                                OASFactory.createOperation()
                                                        .requestBody(
                                                                OASFactory.createRequestBody()
                                                                        .content(
                                                                                OASFactory
                                                                                        .createContent()
                                                                                        .addMediaType(
                                                                                                "multipart/form-data",
                                                                                                OASFactory
                                                                                                        .createMediaType()
                                                                                                        .schema(
                                                                                                                inline)))))));
        return openAPI;
    }

    private static Schema body(OpenAPI openAPI, String path) {
        return openAPI.getPaths()
                .getPathItem(path)
                .getPOST()
                .getRequestBody()
                .getContent()
                .getMediaType("multipart/form-data")
                .getSchema();
    }

    @Test
    void hoistsBeanIntoNamedComponentWithSpringdocShapes() throws Exception {
        OpenAPI openAPI = spec("/p");
        Method m = Resource.class.getMethod("plain", Request.class);
        FormBodySchemas.apply(openAPI, Map.of("POST /p", m));

        assertEquals("#/components/schemas/Request", body(openAPI, "/p").getRef());
        Schema request = openAPI.getComponents().getSchemas().get("Request");
        assertEquals(List.of("mode"), request.getRequired());
        assertEquals(
                List.of("FAST", "SLOW", "FAST", "SLOW"), prop(request, "mode").getEnumeration());
        assertNull(prop(request, "mode").getAllOf());
        assertEquals(List.of(Schema.SchemaType.NUMBER), prop(request, "width").getType());
        assertNull(prop(request, "width").getFormat());
        assertNull(prop(request, "image").getDescription());
        assertEquals("Crop pages", prop(request, "pageNumbers").getDescription());
        assertEquals("#/components/schemas/Area", prop(request, "areas").getItems().getRef());
        assertEquals(List.of(Schema.SchemaType.INTEGER), prop(request, "computed").getType());
        Schema area = openAPI.getComponents().getSchemas().get("Area");
        assertEquals("Areas", area.getDescription());
        assertEquals(List.of("page"), area.getRequired());
    }

    @Test
    void keepsFilePartsBesideTheBeanProperty() throws Exception {
        OpenAPI openAPI = spec("/f");
        Method m = Resource.class.getMethod("withFile", FileUpload.class, Request.class);
        FormBodySchemas.apply(openAPI, Map.of("POST /f", m));

        Schema body = body(openAPI, "/f");
        assertNull(body.getRef());
        assertEquals(List.of("file", "request"), List.copyOf(body.getProperties().keySet()));
        assertEquals("#/components/schemas/Request", prop(body, "request").getRef());
        assertFalse(
                openAPI.getComponents()
                        .getSchemas()
                        .get("Request")
                        .getProperties()
                        .containsKey("file"));
    }
}
