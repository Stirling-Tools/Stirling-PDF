package stirling.software.SPDF.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.core.MultivaluedHashMap;
import jakarta.ws.rs.core.MultivaluedMap;

import stirling.software.SPDF.service.EditorFontRegistry;
import stirling.software.SPDF.service.EditorFontRegistry.EditorFontFace;
import stirling.software.SPDF.service.EditorFontRegistry.EditorFontFamily;
import stirling.software.SPDF.service.EditorFontRegistry.EditorFontManifest;
import stirling.software.SPDF.service.EditorFontRegistry.FontFile;
import stirling.software.SPDF.service.EditorFontRegistry.Snapshot;
import stirling.software.common.io.FileSystemResource;
import stirling.software.common.io.Resource;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseEntityFilter;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class EditorFontControllerTest {

    private static final String ID = "a".repeat(64);
    private static final String ETAG = "0123456789abcdef0123456789abcdef";

    @TempDir Path tempDir;

    private EditorFontRegistry registry;
    private EditorFontController controller;

    /** Status and headers after the response filter that turns ResponseEntity into HTTP. */
    private record Written(int status, MultivaluedMap<String, Object> headers, Object entity) {
        String header(String name) {
            List<Object> values = headers.get(name);
            return values == null || values.isEmpty() ? null : String.valueOf(values.get(0));
        }
    }

    @BeforeEach
    void setUp() {
        registry = mock(EditorFontRegistry.class);
        EditorFontFace face =
                new EditorFontFace(ID, "Regular", false, false, 400, "AcmeSans", "ttf", 4);
        when(registry.snapshot())
                .thenReturn(
                        new Snapshot(
                                new EditorFontManifest(
                                        List.of(new EditorFontFamily("Acme Sans", List.of(face)))),
                                ETAG));
        controller = new EditorFontController(registry);
    }

    private static Written write(ResponseEntity<?> entity, String ifNoneMatch) throws Exception {
        ContainerRequestContext request = mock(ContainerRequestContext.class);
        when(request.getMethod()).thenReturn("GET");
        when(request.getHeaderString("If-None-Match")).thenReturn(ifNoneMatch);

        MultivaluedMap<String, Object> headers = new MultivaluedHashMap<>();
        AtomicInteger status = new AtomicInteger(200);
        AtomicReference<Object> body = new AtomicReference<>(entity);
        ContainerResponseContext response = mock(ContainerResponseContext.class);
        when(response.getHeaders()).thenReturn(headers);
        when(response.getStatus()).thenAnswer(i -> status.get());
        when(response.getEntity()).thenAnswer(i -> body.get());
        when(response.getHeaderString(anyString()))
                .thenAnswer(
                        i -> {
                            List<Object> v = headers.get(i.getArgument(0));
                            return v == null || v.isEmpty() ? null : String.valueOf(v.get(0));
                        });
        doAnswer(i -> status.getAndSet(i.getArgument(0))).when(response).setStatus(anyInt());
        doAnswer(i -> body.getAndSet(i.getArgument(0))).when(response).setEntity(any());
        doAnswer(i -> body.getAndSet(i.getArgument(0)))
                .when(response)
                .setEntity(any(), any(), any());

        new ResponseEntityFilter().filter(request, response);
        return new Written(status.get(), headers, body.get());
    }

    @Test
    void manifestIsRevalidatedByEtag() throws Exception {
        ResponseEntity<EditorFontManifest> response = controller.manifest();
        Written ok = write(response, null);

        assertThat(ok.status()).isEqualTo(200);
        assertThat(ok.header("ETag")).isEqualTo("\"" + ETAG + "\"");
        assertThat(ok.header("Cache-Control")).contains("no-cache");
        JsonNode json = JsonMapper.builder().build().valueToTree(response.getBody());
        assertThat(json.at("/families/0/family").asString()).isEqualTo("Acme Sans");
        assertThat(json.at("/families/0/faces/0/id").asString()).isEqualTo(ID);
        assertThat(json.at("/families/0/faces/0/path").isMissingNode()).isTrue();

        Written revalidated = write(controller.manifest(), "\"" + ETAG + "\"");
        assertThat(revalidated.status()).isEqualTo(304);
        assertThat(revalidated.entity()).isNull();
        assertThat(revalidated.header("Cache-Control")).isEqualTo("no-cache, private");
    }

    @Test
    void fontBytesAreImmutableAndContentAddressed() throws Exception {
        Path font = tempDir.resolve("Acme.ttf");
        Files.write(font, new byte[] {0, 1, 0, 0});
        when(registry.resolve(ID))
                .thenReturn(Optional.of(new FontFile(new FileSystemResource(font), "ttf", 4)));

        ResponseEntity<Resource> response = controller.font(ID);
        Written ok = write(response, null);

        assertThat(ok.status()).isEqualTo(200);
        assertThat(ok.header("Content-Type")).isEqualTo("font/ttf");
        assertThat(ok.header("Cache-Control")).contains("immutable").contains("private");
        assertThat(ok.header("ETag")).isEqualTo("\"" + ID + "\"");
        assertThat(ok.header("X-Content-Type-Options")).isEqualTo("nosniff");
        try (InputStream in = response.getBody().getInputStream()) {
            assertThat(in.readAllBytes()).containsExactly(0, 1, 0, 0);
        }

        Written revalidated = write(controller.font(ID), "\"" + ID + "\"");
        assertThat(revalidated.status()).isEqualTo(304);
        assertThat(revalidated.header("Cache-Control"))
                .contains("immutable")
                .doesNotContain("no-store");
    }

    @Test
    void unknownFontIsNotFound() {
        when(registry.resolve("missing")).thenReturn(Optional.empty());

        assertThat(controller.font("missing").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }
}
