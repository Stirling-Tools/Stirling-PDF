package stirling.software.SPDF.controller.api.converters;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.lang.foreign.MemorySegment;
import java.lang.foreign.ValueLayout;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.rendering.ImageType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.SPDF.config.EndpointConfiguration;
import stirling.software.SPDF.model.api.converters.ConvertToImageRequest;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ApplicationContextProvider;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.PdfUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfImageConverter;
import stirling.software.jpdfium.PdfPage;
import stirling.software.jpdfium.internal.RenderedPageView;
import stirling.software.jpdfium.model.ImageFormat;
import stirling.software.jpdfium.model.PageSize;
import stirling.software.jpdfium.model.RenderFlags;
import stirling.software.jpdfium.vips.VipsEncodeOptions;
import stirling.software.jpdfium.vips.VipsEncoder;
import stirling.software.jpdfium.vips.VipsFormat;

/**
 * Extra branch coverage for {@link ConvertImgPDFController#convertToImage} not exercised by the
 * existing tests: the null-result logging branch and the native libvips WebP response paths. The
 * JPDFium rendering/encoding and Spring response boundaries are mocked so no native codec runs.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ConvertImgPDFController extra convertToImage branches")
class ConvertImgPDFControllerExtraTest {

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;
    @Mock private EndpointConfiguration endpointConfiguration;

    @InjectMocks private ConvertImgPDFController controller;

    @TempDir Path tempDir;

    private static byte[] tinyPdfBytes(int pages) throws IOException {
        try (PDDocument doc = new PDDocument();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            for (int i = 0; i < pages; i++) {
                doc.addPage(new PDPage(PDRectangle.A4));
            }
            doc.save(baos);
            return baos.toByteArray();
        }
    }

    private static PDDocument tinyDocument(int pages) {
        PDDocument doc = new PDDocument();
        for (int i = 0; i < pages; i++) {
            doc.addPage(new PDPage(PDRectangle.A4));
        }
        return doc;
    }

    private static MockMultipartFile pdfFile(byte[] bytes) {
        return new MockMultipartFile("fileInput", "source.pdf", "application/pdf", bytes);
    }

    private ConvertToImageRequest baseRequest(byte[] pdf, String format) {
        ConvertToImageRequest request = new ConvertToImageRequest();
        request.setFileInput(pdfFile(pdf));
        request.setImageFormat(format);
        request.setSingleOrMultiple("single");
        request.setColorType("color");
        request.setDpi(72);
        request.setPageNumbers("all");
        request.setIncludeAnnotations(false);
        return request;
    }

    @Nested
    @DisplayName("non-webp branches")
    class NonWebp {

        @Test
        @DisplayName("null render result still produces a single-image response")
        void nullResultStillResponds() throws Exception {
            byte[] pdfBytes = tinyPdfBytes(1);
            ConvertToImageRequest request = baseRequest(pdfBytes, "png");

            Mockito.when(pdfDocumentFactory.load(any(MockMultipartFile.class)))
                    .thenReturn(tinyDocument(1));

            @SuppressWarnings("unchecked")
            ResponseEntity<byte[]> expected = Mockito.mock(ResponseEntity.class);

            try (MockedStatic<PdfUtils> pu = Mockito.mockStatic(PdfUtils.class);
                    MockedStatic<WebResponseUtils> wr =
                            Mockito.mockStatic(WebResponseUtils.class)) {

                // Null bytes hit the "resultant bytes is null" log branch but still respond.
                pu.when(
                                () ->
                                        PdfUtils.convertFromPdf(
                                                eq(pdfDocumentFactory),
                                                any(byte[].class),
                                                eq("PNG"),
                                                eq(ImageType.RGB),
                                                eq(true),
                                                eq(72),
                                                any(String.class),
                                                eq(false)))
                        .thenReturn(null);
                wr.when(
                                () ->
                                        WebResponseUtils.bytesToWebResponse(
                                                any(), any(String.class), any(MediaType.class)))
                        .thenReturn(expected);

                ResponseEntity<?> response = controller.convertToImage(request);

                assertThat(response).isSameAs(expected);
            }
        }
    }

    @Nested
    @DisplayName("webp via JPDFium/libvips branch")
    class WebpViaJpdfium {

        @BeforeEach
        void createTempFiles() throws IOException {
            Mockito.when(tempFileManager.createManagedTempFile(any(String.class)))
                    .thenAnswer(
                            invocation -> {
                                String suffix = invocation.getArgument(0);
                                Path path = Files.createTempFile(tempDir, "webp-test", suffix);
                                TempFile tempFile = Mockito.mock(TempFile.class);
                                Mockito.when(tempFile.getPath()).thenReturn(path);
                                Mockito.when(tempFile.getFile()).thenReturn(path.toFile());
                                Mockito.when(tempFile.getAbsolutePath())
                                        .thenReturn(path.toString());
                                Mockito.doAnswer(
                                                ignored -> {
                                                    Files.deleteIfExists(path);
                                                    return null;
                                                })
                                        .when(tempFile)
                                        .close();
                                return tempFile;
                            });
        }

        @Test
        @DisplayName("throws when no WebP encoder is available on this platform")
        void noWebpEncoderThrows() throws Exception {
            byte[] pdfBytes = tinyPdfBytes(1);
            ConvertToImageRequest request = baseRequest(pdfBytes, "webp");

            Mockito.when(pdfDocumentFactory.load(any(MockMultipartFile.class)))
                    .thenReturn(tinyDocument(1));

            try (MockedStatic<PdfImageConverter> pic =
                    Mockito.mockStatic(PdfImageConverter.class)) {
                pic.when(() -> PdfImageConverter.canWrite(ImageFormat.WEBP)).thenReturn(false);

                assertThatThrownBy(() -> controller.convertToImage(request))
                        .isInstanceOf(IllegalStateException.class)
                        .hasMessageContaining("WebP encoding is not available");
            }
        }

        @Test
        @DisplayName(
                "single WebP combines all pages in native memory and renders annotations when asked")
        void singleWebpCombinesPagesAndIncludesAnnotations() throws Exception {
            byte[] pdfBytes = tinyPdfBytes(2);
            ConvertToImageRequest request = baseRequest(pdfBytes, "webp");
            request.setSingleOrMultiple("single");
            request.setIncludeAnnotations(true);

            Mockito.when(pdfDocumentFactory.load(any(MockMultipartFile.class)))
                    .thenReturn(tinyDocument(2));

            PdfDocument document = Mockito.mock(PdfDocument.class);
            PdfPage first = Mockito.mock(PdfPage.class);
            PdfPage second = Mockito.mock(PdfPage.class);
            Mockito.when(document.pageCount()).thenReturn(2);
            Mockito.when(document.page(0)).thenReturn(first);
            Mockito.when(document.page(1)).thenReturn(second);
            Mockito.when(first.size()).thenReturn(new PageSize(100f, 200f));
            Mockito.when(second.size()).thenReturn(new PageSize(50f, 100f));
            int renderFlags = RenderFlags.ANNOTATIONS | RenderFlags.REVERSE_BYTE_ORDER;
            Mockito.doAnswer(
                            invocation -> {
                                fillPixels(
                                        invocation.getArgument(0),
                                        invocation.getArgument(1),
                                        invocation.getArgument(2),
                                        255,
                                        0,
                                        0,
                                        255);
                                return null;
                            })
                    .when(first)
                    .renderInto(any(MemorySegment.class), eq(100), eq(200), eq(renderFlags));
            Mockito.doAnswer(
                            invocation -> {
                                fillPixels(
                                        invocation.getArgument(0),
                                        invocation.getArgument(1),
                                        invocation.getArgument(2),
                                        0,
                                        255,
                                        0,
                                        255);
                                return null;
                            })
                    .when(second)
                    .renderInto(any(MemorySegment.class), eq(50), eq(100), eq(renderFlags));

            byte[] webpBytes = {1, 2, 3};
            byte[][] encodedPixels = new byte[1][];
            int[] encodedDimensions = new int[2];
            ArgumentCaptor<TempFile> responseFileCaptor = ArgumentCaptor.forClass(TempFile.class);
            @SuppressWarnings("unchecked")
            ResponseEntity<Resource> expected = Mockito.mock(ResponseEntity.class);
            try (MockedStatic<PdfDocument> docs = Mockito.mockStatic(PdfDocument.class);
                    MockedStatic<PdfImageConverter> pic =
                            Mockito.mockStatic(PdfImageConverter.class);
                    MockedStatic<VipsEncoder> vips = Mockito.mockStatic(VipsEncoder.class);
                    MockedStatic<WebResponseUtils> wr =
                            Mockito.mockStatic(WebResponseUtils.class)) {
                docs.when(() -> PdfDocument.open(any(byte[].class))).thenReturn(document);
                pic.when(() -> PdfImageConverter.canWrite(ImageFormat.WEBP)).thenReturn(true);
                vips.when(
                                () ->
                                        VipsEncoder.encodeToFile(
                                                any(RenderedPageView.class),
                                                any(Path.class),
                                                any(VipsEncodeOptions.class)))
                        .thenAnswer(
                                invocation -> {
                                    RenderedPageView view = invocation.getArgument(0);
                                    Path output = invocation.getArgument(1);
                                    VipsEncodeOptions options = invocation.getArgument(2);
                                    assertThat(options.format()).isEqualTo(VipsFormat.WEBP);
                                    assertThat(options.quality()).isEqualTo(100);
                                    encodedDimensions[0] = view.width();
                                    encodedDimensions[1] = view.height();
                                    encodedPixels[0] = view.pixels().toArray(ValueLayout.JAVA_BYTE);
                                    Files.write(output, webpBytes);
                                    return null;
                                });
                wr.when(
                                () ->
                                        WebResponseUtils.fileToWebResponse(
                                                responseFileCaptor.capture(),
                                                any(String.class),
                                                any(MediaType.class)))
                        .thenReturn(expected);

                ResponseEntity<?> response = controller.convertToImage(request);

                assertThat(response).isSameAs(expected);
            }

            assertThat(encodedDimensions).containsExactly(100, 300);
            assertPixel(encodedPixels[0], 100, 0, 0, 255, 0, 0, 255);
            assertPixel(encodedPixels[0], 100, 25, 200, 0, 255, 0, 255);
            assertPixel(encodedPixels[0], 100, 0, 200, 255, 255, 255, 255);
            assertThat(Files.readAllBytes(responseFileCaptor.getValue().getPath()))
                    .containsExactly(webpBytes);
        }

        @Test
        @DisplayName("multi WebP ZIP uses deterministic one-based page names")
        void multiWebpZipUsesOneBasedPageNames() throws Exception {
            byte[] pdfBytes = tinyPdfBytes(2);
            ConvertToImageRequest request = baseRequest(pdfBytes, "webp");
            request.setSingleOrMultiple("multiple");
            request.setIncludeAnnotations(false);

            Mockito.when(pdfDocumentFactory.load(any(MockMultipartFile.class)))
                    .thenReturn(tinyDocument(2));

            PdfDocument document = Mockito.mock(PdfDocument.class);
            PdfPage first = Mockito.mock(PdfPage.class);
            PdfPage second = Mockito.mock(PdfPage.class);
            Mockito.when(document.pageCount()).thenReturn(2);
            Mockito.when(document.page(0)).thenReturn(first);
            Mockito.when(document.page(1)).thenReturn(second);
            Mockito.when(first.size()).thenReturn(new PageSize(8f, 8f));
            Mockito.when(second.size()).thenReturn(new PageSize(8f, 8f));
            int renderFlags = RenderFlags.LCD_TEXT | RenderFlags.REVERSE_BYTE_ORDER;
            Mockito.doAnswer(
                            invocation -> {
                                fillPixels(
                                        invocation.getArgument(0),
                                        invocation.getArgument(1),
                                        invocation.getArgument(2),
                                        255,
                                        0,
                                        0,
                                        255);
                                return null;
                            })
                    .when(first)
                    .renderInto(any(MemorySegment.class), eq(8), eq(8), eq(renderFlags));
            Mockito.doAnswer(
                            invocation -> {
                                fillPixels(
                                        invocation.getArgument(0),
                                        invocation.getArgument(1),
                                        invocation.getArgument(2),
                                        0,
                                        0,
                                        255,
                                        255);
                                return null;
                            })
                    .when(second)
                    .renderInto(any(MemorySegment.class), eq(8), eq(8), eq(renderFlags));

            ArgumentCaptor<TempFile> responseFileCaptor = ArgumentCaptor.forClass(TempFile.class);
            @SuppressWarnings("unchecked")
            ResponseEntity<Resource> expected = Mockito.mock(ResponseEntity.class);
            try (MockedStatic<PdfDocument> docs = Mockito.mockStatic(PdfDocument.class);
                    MockedStatic<PdfImageConverter> pic =
                            Mockito.mockStatic(PdfImageConverter.class);
                    MockedStatic<VipsEncoder> vips = Mockito.mockStatic(VipsEncoder.class);
                    MockedStatic<WebResponseUtils> wr =
                            Mockito.mockStatic(WebResponseUtils.class)) {
                docs.when(() -> PdfDocument.open(any(byte[].class))).thenReturn(document);
                pic.when(() -> PdfImageConverter.canWrite(ImageFormat.WEBP)).thenReturn(true);
                vips.when(
                                () ->
                                        VipsEncoder.encodeToFile(
                                                any(RenderedPageView.class),
                                                any(Path.class),
                                                any(VipsEncodeOptions.class)))
                        .thenAnswer(
                                invocation -> {
                                    RenderedPageView view = invocation.getArgument(0);
                                    Path output = invocation.getArgument(1);
                                    int firstPixel =
                                            view.pixels().get(ValueLayout.JAVA_INT_UNALIGNED, 0);
                                    boolean red = (firstPixel & 0xFF) == 255;
                                    Files.write(
                                            output,
                                            (red ? "first" : "second")
                                                    .getBytes(StandardCharsets.UTF_8));
                                    return null;
                                });
                wr.when(
                                () ->
                                        WebResponseUtils.zipFileToWebResponse(
                                                responseFileCaptor.capture(), any(String.class)))
                        .thenReturn(expected);

                assertThat(controller.convertToImage(request)).isSameAs(expected);
            }

            List<String> names = new ArrayList<>();
            List<String> contents = new ArrayList<>();
            try (ZipInputStream zip =
                    new ZipInputStream(
                            Files.newInputStream(responseFileCaptor.getValue().getPath()))) {
                ZipEntry entry;
                while ((entry = zip.getNextEntry()) != null) {
                    names.add(entry.getName());
                    contents.add(new String(zip.readAllBytes(), StandardCharsets.UTF_8));
                }
            }
            assertThat(names).containsExactly("page_1.webp", "page_2.webp");
            assertThat(contents).containsExactly("first", "second");
            Mockito.verify(first)
                    .renderInto(any(MemorySegment.class), eq(8), eq(8), eq(renderFlags));
            Mockito.verify(second)
                    .renderInto(any(MemorySegment.class), eq(8), eq(8), eq(renderFlags));
        }

        @Test
        @DisplayName("single WebP rejects a combined canvas over the image memory limit")
        void singleWebpRejectsOversizedCombinedCanvas() throws Exception {
            byte[] pdfBytes = tinyPdfBytes(2);
            ConvertToImageRequest request = baseRequest(pdfBytes, "webp");
            request.setSingleOrMultiple("single");

            Mockito.when(pdfDocumentFactory.load(any(MockMultipartFile.class)))
                    .thenReturn(tinyDocument(2));

            PdfDocument document = Mockito.mock(PdfDocument.class);
            PdfPage first = Mockito.mock(PdfPage.class);
            PdfPage second = Mockito.mock(PdfPage.class);
            Mockito.when(document.pageCount()).thenReturn(2);
            Mockito.when(document.page(0)).thenReturn(first);
            Mockito.when(document.page(1)).thenReturn(second);
            Mockito.when(first.size()).thenReturn(new PageSize(1000f, 1000f));
            Mockito.when(second.size()).thenReturn(new PageSize(1000f, 1000f));

            ApplicationProperties properties = new ApplicationProperties();
            ApplicationProperties.System system = new ApplicationProperties.System();
            system.setMaxImageMegapixels(1);
            properties.setSystem(system);

            try (MockedStatic<PdfDocument> docs = Mockito.mockStatic(PdfDocument.class);
                    MockedStatic<PdfImageConverter> pic =
                            Mockito.mockStatic(PdfImageConverter.class);
                    MockedStatic<ApplicationContextProvider> context =
                            Mockito.mockStatic(ApplicationContextProvider.class)) {
                docs.when(() -> PdfDocument.open(any(byte[].class))).thenReturn(document);
                pic.when(() -> PdfImageConverter.canWrite(ImageFormat.WEBP)).thenReturn(true);
                context.when(() -> ApplicationContextProvider.getBean(ApplicationProperties.class))
                        .thenReturn(properties);

                assertThatThrownBy(() -> controller.convertToImage(request))
                        .isInstanceOfSatisfying(
                                ExceptionUtils.OutOfMemoryDpiException.class,
                                e ->
                                        assertThat(e.getErrorCode())
                                                .isEqualTo(
                                                        ExceptionUtils.ErrorCode
                                                                .COMBINED_IMAGE_TOO_LARGE
                                                                .getCode()));
            }
            Mockito.verify(first, Mockito.never())
                    .renderInto(any(MemorySegment.class), anyInt(), anyInt(), anyInt());
            Mockito.verify(second, Mockito.never())
                    .renderInto(any(MemorySegment.class), anyInt(), anyInt(), anyInt());
        }
    }

    private static void fillPixels(
            MemorySegment pixels, int width, int height, int red, int green, int blue, int alpha) {
        int rgba =
                ((alpha & 0xFF) << 24)
                        | ((blue & 0xFF) << 16)
                        | ((green & 0xFF) << 8)
                        | (red & 0xFF);
        long count = (long) width * height;
        for (long i = 0; i < count; i++) {
            pixels.set(ValueLayout.JAVA_INT_UNALIGNED, i * 4L, rgba);
        }
    }

    private static void assertPixel(
            byte[] rgba, int width, int x, int y, int red, int green, int blue, int alpha) {
        int offset = (y * width + x) * 4;
        assertThat(rgba[offset] & 0xFF).isEqualTo(red);
        assertThat(rgba[offset + 1] & 0xFF).isEqualTo(green);
        assertThat(rgba[offset + 2] & 0xFF).isEqualTo(blue);
        assertThat(rgba[offset + 3] & 0xFF).isEqualTo(alpha);
    }
}
