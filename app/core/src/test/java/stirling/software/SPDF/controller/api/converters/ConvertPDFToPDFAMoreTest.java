package stirling.software.SPDF.controller.api.converters;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.state.PDExtendedGraphicsState;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceDictionary;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.SPDF.model.api.converters.PdfToPdfARequest;
import stirling.software.SPDF.service.VeraPDFService;
import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.PdfaLevelAServiceInterface;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

/**
 * Additional coverage for {@link ConvertPDFToPDFA} focusing on the end-to-end conversion flows
 * (handlePdfAConversion / handlePdfXConversion / convertPDDocumentToPDFA). PDF/X runs through
 * JPDFium in-process; PDF/A external boundaries are mocked with mockStatic so no real binary runs.
 */
@DisplayName("ConvertPDFToPDFA additional flow tests")
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class ConvertPDFToPDFAMoreTest {

    @TempDir Path tempDir;

    @Mock private RuntimePathConfig runtimePathConfig;
    @Mock private VeraPDFService veraPDFService;
    @Mock private PdfaLevelAServiceInterface pdfaLevelAService;
    @Mock private TempFileManager tempFileManager;

    private ConvertPDFToPDFA newController() {
        return new ConvertPDFToPDFA(
                runtimePathConfig,
                veraPDFService,
                pdfaLevelAService,
                tempFileManager,
                new ApplicationProperties(),
                mock(stirling.software.SPDF.service.OfficeConversionService.class));
    }

    private static ResponseEntity<Resource> streamingOk(byte[] bytes) {
        return ResponseEntity.ok(new ByteArrayResource(bytes));
    }

    // ---- reflection helpers ----------------------------------------------------------------

    @SuppressWarnings("unchecked")
    private <T> T invokeInstance(Object target, String methodName, Object... args)
            throws Exception {
        Method method = findMethod(methodName, args.length);
        method.setAccessible(true);
        try {
            return (T) method.invoke(target, args);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof Exception ex) {
                throw ex;
            }
            throw new RuntimeException(cause);
        }
    }

    private static Method findMethod(String methodName, int argCount) {
        for (Method method : ConvertPDFToPDFA.class.getDeclaredMethods()) {
            if (method.getName().equals(methodName) && method.getParameterCount() == argCount) {
                return method;
            }
        }
        throw new IllegalStateException(
                "No method " + methodName + " with " + argCount + " params");
    }

    private static Object resolvePdfaProfile(String token) throws Exception {
        Class<?> enumClass = null;
        for (Class<?> inner : ConvertPDFToPDFA.class.getDeclaredClasses()) {
            if (inner.getSimpleName().equals("PdfaProfile")) {
                enumClass = inner;
            }
        }
        Method m = enumClass.getDeclaredMethod("fromRequest", String.class);
        m.setAccessible(true);
        return m.invoke(null, token);
    }

    private static Object resolvePdfXProfile(String token) throws Exception {
        Class<?> enumClass = null;
        for (Class<?> inner : ConvertPDFToPDFA.class.getDeclaredClasses()) {
            if (inner.getSimpleName().equals("PdfXProfile")) {
                enumClass = inner;
            }
        }
        Method m = enumClass.getDeclaredMethod("fromRequest", String.class);
        m.setAccessible(true);
        return m.invoke(null, token);
    }

    // ---- pdf builders ----------------------------------------------------------------------

    private PDDocument simplePdf() throws IOException {
        PDDocument document = new PDDocument();
        PDPage page = new PDPage(PDRectangle.A4);
        document.addPage(page);
        try (PDPageContentStream cs = new PDPageContentStream(document, page)) {
            cs.beginText();
            cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
            cs.newLineAtOffset(100, 700);
            cs.showText("hello world");
            cs.endText();
        }
        return document;
    }

    private byte[] simplePdfBytes() throws IOException {
        try (PDDocument document = simplePdf()) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            document.save(baos);
            return baos.toByteArray();
        }
    }

    private MockMultipartFile pdfFile() throws IOException {
        return new MockMultipartFile("fileInput", "input.pdf", "application/pdf", simplePdfBytes());
    }

    private MockMultipartFile symbolFontPdfFile() throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.SYMBOL);
            PDResources resources = new PDResources();
            resources.put(COSName.getPDFName("F1"), font);
            page.setResources(resources);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.beginText();
                content.setFont(font, 12);
                content.newLineAtOffset(100, 700);
                content.showText("\u03b1\u03b2\u03b3");
                content.endText();
            }
            document.save(output);
            return new MockMultipartFile(
                    "fileInput", "symbol-font.pdf", "application/pdf", output.toByteArray());
        }
    }

    private MockMultipartFile customFontPdfFile() throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            font.getCOSObject().setName(COSName.BASE_FONT, "CustomSans");
            PDResources resources = new PDResources();
            resources.put(COSName.getPDFName("F1"), font);
            page.setResources(resources);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.beginText();
                content.setFont(font, 12);
                content.newLineAtOffset(100, 700);
                content.showText("custom font");
                content.endText();
            }
            document.save(output);
            return new MockMultipartFile(
                    "fileInput", "custom-font.pdf", "application/pdf", output.toByteArray());
        }
    }

    private MockMultipartFile formWidgetHelveticaPdf() throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);

            PDAcroForm acroForm = new PDAcroForm(document);
            PDTextField field = new PDTextField(acroForm);
            field.setPartialName("name1");
            acroForm.getFields().add(field);
            document.getDocumentCatalog().setAcroForm(acroForm);

            PDAnnotationWidget widget = field.getWidgets().get(0);
            widget.setRectangle(new PDRectangle(100, 650, 100, 15));
            PDAppearanceDictionary appearance = new PDAppearanceDictionary();
            PDAppearanceStream normal = new PDAppearanceStream(document);
            normal.setBBox(new PDRectangle(100, 15));
            normal.setResources(new PDResources());
            appearance.setNormalAppearance(normal);
            widget.setAppearance(appearance);
            page.getAnnotations().add(widget);

            try (PDPageContentStream content = new PDPageContentStream(document, normal)) {
                content.beginText();
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                content.newLineAtOffset(2, 3);
                content.showText("WIDGET VALUE");
                content.endText();
            }

            document.save(output);
            return new MockMultipartFile(
                    "fileInput", "widget.pdf", "application/pdf", output.toByteArray());
        }
    }

    private MockMultipartFile transparentPdfFile() throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            PDExtendedGraphicsState transparent = new PDExtendedGraphicsState();
            transparent.setNonStrokingAlphaConstant(0.5f);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.setGraphicsStateParameters(transparent);
                content.setNonStrokingColor(1f, 0f, 0f);
                content.addRect(100, 100, 200, 200);
                content.fill();
            }
            document.save(output);
            return new MockMultipartFile(
                    "fileInput", "transparent.pdf", "application/pdf", output.toByteArray());
        }
    }

    private MockMultipartFile helveticaTextPdf(String text) throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.beginText();
                content.setFont(font, 12);
                content.newLineAtOffset(100, 700);
                content.showText(text);
                content.endText();
                // A long content stream sits outside PDFBox's read buffer, so a save that
                // truncates the source loses it exactly like a real-world document.
                for (int i = 0; i < 3000; i++) {
                    content.beginText();
                    content.newLineAtOffset(100, 650);
                    content.showText("padding line " + i);
                    content.endText();
                }
            }
            document.save(output);
            return new MockMultipartFile(
                    "fileInput", "helvetica.pdf", "application/pdf", output.toByteArray());
        }
    }

    private TempFile managedTempFile() throws IOException {
        File f = Files.createTempFile(tempDir, "managed", ".pdf").toFile();
        TempFile tf = mock(TempFile.class);
        lenient().when(tf.getFile()).thenReturn(f);
        lenient().when(tf.getPath()).thenReturn(f.toPath());
        return tf;
    }

    @Nested
    @DisplayName("handlePdfXConversion via pdfToPdfA endpoint")
    class PdfXConversion {

        @Test
        @DisplayName("all PDF/X profiles convert and return a PDF")
        void pdfXAllProfiles() throws Exception {
            for (String token : List.of("pdfx-1a", "pdfx-3", "pdfx-4", "pdfx-6")) {
                float version =
                        switch (token) {
                            case "pdfx-1a", "pdfx-3" -> 1.3f;
                            case "pdfx-4" -> 1.6f;
                            case "pdfx-6" -> 2.0f;
                            default -> throw new IllegalStateException(token);
                        };
                TempFile managed = managedTempFile();
                when(tempFileManager.createManagedTempFile(anyString())).thenReturn(managed);

                PdfToPdfARequest request = new PdfToPdfARequest();
                request.setFileInput(pdfFile());
                request.setOutputFormat(token);

                ResponseEntity<Resource> expected = streamingOk("ok".getBytes());
                try (MockedStatic<WebResponseUtils> wr =
                        Mockito.mockStatic(WebResponseUtils.class)) {
                    wr.when(
                                    () ->
                                            WebResponseUtils.pdfFileToWebResponse(
                                                    any(TempFile.class), anyString()))
                            .thenReturn(expected);
                    ResponseEntity<Resource> response = newController().pdfToPdfA(request);
                    assertThat(response).as(token).isSameAs(expected);
                    try (PDDocument output = Loader.loadPDF(managed.getFile())) {
                        assertThat(output.getVersion()).as(token).isEqualTo(version);
                        assertThat(
                                        output.getPage(0)
                                                .getCOSObject()
                                                .getDictionaryObject(COSName.TRIM_BOX))
                                .as(token)
                                .isNotNull();
                        assertThat(output.getDocumentInformation().getTitle())
                                .as(token)
                                .isNotBlank();
                    }
                }
            }
        }

        @Test
        @DisplayName("PDF/X-1a embeds a non-embedded Standard 14 font")
        void pdfX1aEmbedsStandardFont() throws Exception {
            TempFile managed = managedTempFile();
            when(tempFileManager.createManagedTempFile(anyString())).thenReturn(managed);

            PdfToPdfARequest request = new PdfToPdfARequest();
            request.setFileInput(pdfFile());
            request.setOutputFormat("pdfx-1a");

            ResponseEntity<Resource> expected = streamingOk("ok".getBytes());
            try (MockedStatic<WebResponseUtils> wr = Mockito.mockStatic(WebResponseUtils.class)) {
                wr.when(
                                () ->
                                        WebResponseUtils.pdfFileToWebResponse(
                                                any(TempFile.class), anyString()))
                        .thenReturn(expected);

                ResponseEntity<Resource> response = newController().pdfToPdfA(request);

                assertThat(response).isSameAs(expected);
                try (PDDocument output = Loader.loadPDF(managed.getFile())) {
                    PDResources resources = output.getPage(0).getResources();
                    assertThat(resources.getFontNames()).isNotEmpty();
                    for (var name : resources.getFontNames()) {
                        PDFont font = resources.getFont(name);
                        assertThat(font.isEmbedded()).as("font %s", font.getName()).isTrue();
                    }
                }
            }
        }

        @Test
        @DisplayName("PDF/X strict mode rejects a font JPDFium cannot resolve")
        void pdfXStrictRejectsUnresolvedFont() throws Exception {
            TempFile managed = managedTempFile();
            when(tempFileManager.createManagedTempFile(anyString())).thenReturn(managed);

            PdfToPdfARequest request = new PdfToPdfARequest();
            request.setFileInput(customFontPdfFile());
            request.setOutputFormat("pdfx-1a");
            request.setStrict(true);

            assertThatThrownBy(() -> newController().pdfToPdfA(request))
                    .isInstanceOf(ResponseStatusException.class)
                    .hasMessageContaining("embedded fonts")
                    .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        @DisplayName("PDF/X embeds a Symbol font through JPDFium")
        void pdfXEmbedsSymbolFont() throws Exception {
            TempFile managed = managedTempFile();
            when(tempFileManager.createManagedTempFile(anyString())).thenReturn(managed);

            PdfToPdfARequest request = new PdfToPdfARequest();
            request.setFileInput(symbolFontPdfFile());
            request.setOutputFormat("pdfx-1a");
            request.setStrict(false);

            ResponseEntity<Resource> expected = streamingOk("ok".getBytes());
            try (MockedStatic<WebResponseUtils> wr = Mockito.mockStatic(WebResponseUtils.class)) {
                wr.when(
                                () ->
                                        WebResponseUtils.pdfFileToWebResponse(
                                                any(TempFile.class), anyString()))
                        .thenReturn(expected);

                assertThat(newController().pdfToPdfA(request)).isSameAs(expected);
                try (PDDocument output = Loader.loadPDF(managed.getFile())) {
                    PDResources resources = output.getPage(0).getResources();
                    assertThat(resources.getFontNames()).isNotEmpty();
                    for (var name : resources.getFontNames()) {
                        PDFont font = resources.getFont(name);
                        assertThat(font.isEmbedded()).as("font %s", font.getName()).isTrue();
                    }
                }
            }
        }

        @Test
        @DisplayName("PDF/X-1a rejects transparent pages instead of flattening them")
        void pdfX1aRejectsTransparentPages() throws Exception {
            TempFile managed = managedTempFile();
            when(tempFileManager.createManagedTempFile(anyString())).thenReturn(managed);

            PdfToPdfARequest request = new PdfToPdfARequest();
            request.setFileInput(transparentPdfFile());
            request.setOutputFormat("pdfx-1a");

            assertThatThrownBy(() -> newController().pdfToPdfA(request))
                    .isInstanceOf(ResponseStatusException.class)
                    .hasMessageContaining("transparency")
                    .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }

        @Test
        @DisplayName("JPDFium success path returns the produced PDF/X file")
        void pdfXSuccess() throws Exception {
            TempFile managed = managedTempFile();
            when(tempFileManager.createManagedTempFile(anyString())).thenReturn(managed);

            PdfToPdfARequest request = new PdfToPdfARequest();
            request.setFileInput(pdfFile());
            request.setOutputFormat("pdfx");

            ResponseEntity<Resource> expected = streamingOk("ok".getBytes());

            try (MockedStatic<WebResponseUtils> wr = Mockito.mockStatic(WebResponseUtils.class)) {
                wr.when(
                                () ->
                                        WebResponseUtils.pdfFileToWebResponse(
                                                any(TempFile.class), anyString()))
                        .thenReturn(expected);

                ResponseEntity<Resource> response = newController().pdfToPdfA(request);

                assertThat(response).isSameAs(expected);
                assertThat(managed.getFile()).exists();
                assertThat(managed.getFile().length()).isGreaterThan(0);
                try (PDDocument output = Loader.loadPDF(managed.getFile())) {
                    assertThat(output.getDocumentCatalog().getOutputIntents()).isNotEmpty();
                    assertThat(output.getVersion()).isEqualTo(1.6f);
                }
                wr.verify(
                        () ->
                                WebResponseUtils.pdfFileToWebResponse(
                                        any(TempFile.class), eq("input.pdf")));
            }
        }

        @Test
        @DisplayName("PDF/X keeps page content when substituting a non-embedded font")
        void pdfxKeepsContentWhenSubstitutingFont() throws Exception {
            TempFile input = managedTempFile();
            TempFile output = managedTempFile();
            when(tempFileManager.createManagedTempFile(anyString())).thenReturn(input, output);

            PdfToPdfARequest request = new PdfToPdfARequest();
            request.setFileInput(helveticaTextPdf("SURVIVES SUBSTITUTION"));
            request.setOutputFormat("pdfx-4");

            ResponseEntity<Resource> expected = streamingOk("ok".getBytes());
            try (MockedStatic<WebResponseUtils> wr = Mockito.mockStatic(WebResponseUtils.class)) {
                wr.when(
                                () ->
                                        WebResponseUtils.pdfFileToWebResponse(
                                                any(TempFile.class), anyString()))
                        .thenReturn(expected);

                assertThat(newController().pdfToPdfA(request)).isSameAs(expected);
            }

            try (PDDocument converted = Loader.loadPDF(output.getFile())) {
                assertThat(new PDFTextStripper().getText(converted))
                        .contains("SURVIVES SUBSTITUTION");
            }
        }
    }
}
