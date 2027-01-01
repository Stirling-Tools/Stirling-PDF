package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.SsrfProtectionService;

class SvgSanitizerTest {

    private SvgSanitizer sanitizer;
    private ApplicationProperties applicationProperties;
    private SsrfProtectionService ssrfProtectionService;

    @BeforeEach
    void setUp() {
        applicationProperties = new ApplicationProperties();
        ssrfProtectionService = mock(SsrfProtectionService.class);
        sanitizer = new SvgSanitizer(ssrfProtectionService, applicationProperties);
    }

    @Test
    void testSanitize_validSvg() throws IOException {
        String svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        assertNotNull(result);
        assertTrue(result.length > 0);
        String output = new String(result, StandardCharsets.UTF_8);
        assertTrue(output.contains("circle"));
    }

    @Test
    void testSanitize_removesScriptElement() throws IOException {
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert('xss')</script><circle r=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(output.contains("script"));
        assertTrue(output.contains("circle"));
    }

    @Test
    void testSanitize_removesEventHandler() throws IOException {
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"10\" onclick=\"alert('xss')\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(output.contains("onclick"));
    }

    @Test
    void testSanitize_removesNamespacedEventHandler() throws IOException {
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:s=\"http://www.w3.org/2000/svg\">"
                        + "<circle r=\"10\" s:onload=\"alert('xss')\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(output.contains("onload"));
    }

    @Test
    void testSanitize_removesJavascriptUrl() throws IOException {
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><a href=\"javascript:alert('xss')\"><circle r=\"10\"/></a></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(output.contains("javascript"));
    }

    @Test
    void testSanitize_rejectsDangerousRootElements() {
        for (String fixture :
                List.of(
                        "root-script-empty.svg",
                        "root-script-text.svg",
                        "root-script-namespaced.svg",
                        "root-foreign-object.svg")) {
            byte[] input = readFixture(fixture);
            IOException error =
                    assertThrows(IOException.class, () -> sanitizer.sanitize(input), fixture);
            assertTrue(error.getMessage().contains("<svg>"), fixture);
        }
    }

    @Test
    void testSanitize_rejectsSvgRootWithForeignNamespace() {
        for (String xml :
                List.of(
                        "<svg xmlns=\"http://www.w3.org/1999/xhtml\"><circle r=\"10\"/></svg>",
                        "<x:svg xmlns:x=\"http://www.w3.org/1999/xhtml\"><x:circle r=\"10\"/></x:svg>")) {
            byte[] input = xml.getBytes(StandardCharsets.UTF_8);
            IOException error = assertThrows(IOException.class, () -> sanitizer.sanitize(input));
            assertTrue(error.getMessage().contains("<svg>"));
        }
    }

    @Test
    void testSanitize_acceptsBareSvgRootWithoutNamespace() throws IOException {
        String svg = "<svg><circle r=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        assertTrue(new String(result, StandardCharsets.UTF_8).contains("circle"));
    }

    private static byte[] readFixture(String name) {
        try (InputStream in =
                SvgSanitizerTest.class.getResourceAsStream(
                        "/stirling/software/common/util/svg-sanitizer/" + name)) {
            assertNotNull(in, name);
            return in.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Test
    void testSanitize_nullInput() {
        assertThrows(IOException.class, () -> sanitizer.sanitize(null));
    }

    @Test
    void testSanitize_emptyInput() {
        assertThrows(IOException.class, () -> sanitizer.sanitize(new byte[0]));
    }

    @Test
    void testSanitize_disabledByConfig() throws IOException {
        applicationProperties.getSystem().setDisableSanitize(true);
        byte[] input =
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>evil</script></svg>"
                        .getBytes(StandardCharsets.UTF_8);
        byte[] result = sanitizer.sanitize(input);
        assertArrayEquals(input, result);
    }

    @Test
    void testSanitize_removesForeignObject() throws IOException {
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><foreignObject><body>evil</body></foreignObject><rect width=\"10\" height=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(output.toLowerCase().contains("foreignobject"));
    }

    @Test
    void testSanitize_invalidXml() {
        byte[] invalid = "not xml at all".getBytes(StandardCharsets.UTF_8);
        assertThrows(IOException.class, () -> sanitizer.sanitize(invalid));
    }

    @Test
    void testSanitize_removesRootRelativeLocalPath() throws IOException {
        when(ssrfProtectionService.isUrlAllowed(anyString())).thenReturn(false);
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\">"
                        + "<image href=\"/tmp/image.png\" width=\"10\" height=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(output.contains("/tmp/image.png"), "Root-relative local path must be stripped");
    }

    @Test
    void testSanitize_removesRelativeLocalPath() throws IOException {
        when(ssrfProtectionService.isUrlAllowed(anyString())).thenReturn(false);
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\">"
                        + "<image href=\"../../assets/image.png\" width=\"10\" height=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(output.contains("assets/image.png"), "Relative local path must be stripped");
    }

    @Test
    void testSanitize_removesRootRelativeWindowsDrivePath() throws IOException {
        when(ssrfProtectionService.isUrlAllowed(anyString())).thenReturn(false);
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\" "
                        + "xmlns:xlink=\"http://www.w3.org/1999/xlink\">"
                        + "<image xlink:href=\"/C:/Users/x/external-image.svg\""
                        + " width=\"10\" height=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertFalse(
                output.contains("external-image"), "Root-relative Windows path must be stripped");
    }

    @Test
    void testSanitize_keepsInDocumentFragmentReference() throws IOException {
        String svg =
                "<svg xmlns=\"http://www.w3.org/2000/svg\">"
                        + "<use href=\"#gradient\"/><rect width=\"10\" height=\"10\"/></svg>";
        byte[] result = sanitizer.sanitize(svg.getBytes(StandardCharsets.UTF_8));
        String output = new String(result, StandardCharsets.UTF_8);
        assertTrue(
                output.contains("#gradient"), "In-document fragment references must be preserved");
    }
}
