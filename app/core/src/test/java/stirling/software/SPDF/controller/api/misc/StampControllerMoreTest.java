package stirling.software.SPDF.controller.api.misc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

import javax.imageio.ImageIO;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import stirling.software.SPDF.model.api.misc.AddStampRequest;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;

/**
 * End-to-end coverage for {@link StampController#addStamp} using real in-memory PDFs and a real
 * {@link CustomPDFDocumentFactory}/{@link TempFileManager}. Exercises the text and image stamping
 * paths, the 1-9 position grid, rotation, opacity, override coordinates, margins, colours and the
 * validation branches that the reflection-based {@code StampControllerTest} does not reach.
 */
class StampControllerMoreTest {

    private CustomPDFDocumentFactory pdfDocumentFactory;
    private TempFileManager tempFileManager;
    private StampController stampController;

    @BeforeEach
    void setUp() {
        pdfDocumentFactory = new CustomPDFDocumentFactory(mock(PdfMetadataService.class));
        tempFileManager = new TempFileManager(new TempFileRegistry(), new ApplicationProperties());
        stampController = new StampController(pdfDocumentFactory, tempFileManager);
    }

    // ---- helpers ------------------------------------------------------------

    /** Build a multi-page PDF (A4) with a little text drawn on each page. */
    private static byte[] buildPdf(int pageCount) throws IOException {
        try (PDDocument document = new PDDocument();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            for (int i = 0; i < pageCount; i++) {
                PDPage page = new PDPage(PDRectangle.A4);
                document.addPage(page);
                try (PDPageContentStream cs = new PDPageContentStream(document, page)) {
                    cs.beginText();
                    cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                    cs.newLineAtOffset(72, 720);
                    cs.showText("Page " + (i + 1));
                    cs.endText();
                }
            }
            document.save(baos);
            return baos.toByteArray();
        }
    }

    private static MockMultipartFile pdfFile(int pageCount) throws IOException {
        return new MockMultipartFile(
                "fileInput", "input.pdf", MediaType.APPLICATION_PDF_VALUE, buildPdf(pageCount));
    }

    /** Build a small PNG image as a multipart file. */
    private static MockMultipartFile pngImage(String name) throws IOException {
        BufferedImage img = new BufferedImage(40, 20, BufferedImage.TYPE_INT_RGB);
        java.awt.Graphics2D g = img.createGraphics();
        g.setColor(java.awt.Color.RED);
        g.fillRect(0, 0, 40, 20);
        g.dispose();
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        ImageIO.write(img, "png", baos);
        return new MockMultipartFile(
                "stampImage", name, MediaType.IMAGE_PNG_VALUE, baos.toByteArray());
    }

    /** A request prefilled with sensible defaults; tests override what they need. */
    private static AddStampRequest baseRequest(MultipartFile pdf) {
        AddStampRequest req = new AddStampRequest();
        req.setFileInput(pdf);
        req.setPageNumbers("all");
        req.setStampType("text");
        req.setStampText("Confidential");
        req.setAlphabet("roman");
        req.setFontSize(30f);
        req.setRotation(0f);
        req.setOpacity(0.5f);
        req.setPosition(5);
        req.setOverrideX(-1f);
        req.setOverrideY(-1f);
        req.setCustomMargin("medium");
        req.setCustomColor("#d3d3d3");
        return req;
    }

    /** Read the response body back into a PDDocument and assert page count. */
    private static void assertValidPdf(ResponseEntity<Resource> response, int expectedPages)
            throws IOException {
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).isNotNull();
        byte[] out;
        try (InputStream is = response.getBody().getInputStream()) {
            out = is.readAllBytes();
        }
        assertThat(out.length).isGreaterThan(0);
        try (PDDocument result = Loader.loadPDF(out)) {
            assertThat(result.getNumberOfPages()).isEqualTo(expectedPages);
        }
    }

    @Nested
    @DisplayName("Text stamp happy paths")
    class TextStamp {

        @Test
        @DisplayName("stamps text on a single-page PDF using positional placement")
        void textStampSinglePage() throws Exception {
            ResponseEntity<Resource> response = stampController.addStamp(baseRequest(pdfFile(1)));
            assertValidPdf(response, 1);
        }

        @Test
        @DisplayName("stamps text on every page of a multi-page PDF")
        void textStampMultiPage() throws Exception {
            ResponseEntity<Resource> response = stampController.addStamp(baseRequest(pdfFile(3)));
            assertValidPdf(response, 3);
        }

        @ParameterizedTest
        @ValueSource(ints = {1, 2, 3, 4, 5, 6, 7, 8, 9})
        @DisplayName("covers each of the 1-9 grid positions")
        void textStampAllPositions(int position) throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setPosition(position);
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("applies rotation to the text stamp")
        void textStampRotated() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setRotation(45f);
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("honours explicit override X/Y coordinates")
        void textStampOverrideCoords() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setOverrideX(100f);
            req.setOverrideY(200f);
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("handles multi-line stamp text with escaped newlines")
        void textStampMultiLine() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampText("Line one\\nLine two\\nLine three");
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("zero font size falls back to default size")
        void textStampZeroFontSize() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setFontSize(0f);
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @ParameterizedTest
        @CsvSource({"small", "medium", "large", "x-large", "unknown-defaults-to-medium"})
        @DisplayName("covers every margin bucket plus the default fallback")
        void textStampMargins(String margin) throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomMargin(margin);
            assertValidPdf(stampController.addStamp(req), 1);
        }
    }

    @Nested
    @DisplayName("Colour handling")
    class ColourHandling {

        @Test
        @DisplayName("accepts a colour without a leading hash")
        void colourWithoutHash() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomColor("ff0000");
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("accepts a colour with a leading hash")
        void colourWithHash() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomColor("#00ff00");
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("falls back to light gray on an unparseable colour")
        void colourInvalidFallsBack() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomColor("not-a-color");
            assertValidPdf(stampController.addStamp(req), 1);
        }
    }

    @Nested
    @DisplayName("Alphabet font selection")
    class AlphabetSelection {

        // Only alphabets whose fonts are bundled under static/fonts are exercised here. Each case
        // stamps text in its own script so the embedded font has glyphs for every character.
        @ParameterizedTest
        @CsvSource({
            "roman,Confidential",
            "unknown,Confidential",
            "arabic,ابج", // Arabic letters present in NotoSansArabic
            "thai,กขค" // Thai letters present in NotoSansThai
        })
        @DisplayName("loads the matching embedded font for supported alphabets")
        void supportedAlphabets(String alphabet, String stampText) throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setAlphabet(alphabet);
            req.setStampText(stampText);
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("keeps periods and umlauts in the default alphabet instead of '?'")
        void romanStampKeepsPunctuationAndUmlauts() throws Exception {
            String stampText =
                    "Reproduktion eines digitalisierten Originals. "
                            + "Die Reproduktion stimmt mit dem Original überein.";
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setAlphabet("roman");
            req.setStampText(stampText);

            ResponseEntity<Resource> response = stampController.addStamp(req);

            try (InputStream is = response.getBody().getInputStream();
                    PDDocument result = Loader.loadPDF(is.readAllBytes())) {
                String extracted = new PDFTextStripper().getText(result);
                assertThat(extracted).contains("Originals. Die").contains("überein.");
                assertThat(extracted).doesNotContain("?");
            }
        }
    }

    @Nested
    @DisplayName("Page selection")
    class PageSelection {

        @Test
        @DisplayName("stamps only the requested subset of pages")
        void stampsPageSubset() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(5));
            req.setPageNumbers("1,3");
            assertValidPdf(stampController.addStamp(req), 5);
        }

        @Test
        @DisplayName("functional page expression selects pages without error")
        void stampsFunctionalPages() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(6));
            req.setPageNumbers("2n");
            assertValidPdf(stampController.addStamp(req), 6);
        }
    }

    @Nested
    @DisplayName("Image stamp happy paths")
    class ImageStamp {

        @Test
        @DisplayName("stamps an image watermark with positional placement")
        void imageStampPositional() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("image");
            req.setStampImage(pngImage("logo.png"));
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @ParameterizedTest
        @ValueSource(ints = {1, 5, 9})
        @DisplayName("covers top/middle/bottom image position rows")
        void imageStampPositions(int position) throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("image");
            req.setPosition(position);
            req.setStampImage(pngImage("logo.png"));
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("rotates and clamps an image stamp at override coords")
        void imageStampRotatedOverride() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("image");
            req.setRotation(30f);
            req.setOverrideX(10f);
            req.setOverrideY(10f);
            req.setStampImage(pngImage("logo.png"));
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("stamp type matching is case-insensitive (IMAGE)")
        void imageStampCaseInsensitive() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("IMAGE");
            req.setStampImage(pngImage("logo.png"));
            assertValidPdf(stampController.addStamp(req), 1);
        }
    }

    @Nested
    @DisplayName("QR code stamp")
    class QrStamp {

        private String stampAndDecodeQr(AddStampRequest req) throws Exception {
            BufferedImage rendered;
            try (InputStream is = stampController.addStamp(req).getBody().getInputStream();
                    PDDocument result = Loader.loadPDF(is.readAllBytes())) {
                rendered = new PDFRenderer(result).renderImageWithDPI(0, 144);
            }
            int width = rendered.getWidth();
            int height = rendered.getHeight();
            int[] pixels = rendered.getRGB(0, 0, width, height, null, 0, width);
            BinaryBitmap bitmap =
                    new BinaryBitmap(
                            new HybridBinarizer(new RGBLuminanceSource(width, height, pixels)));
            return new QRCodeReader().decode(bitmap).getText();
        }

        @Test
        @DisplayName("multi-byte content survives the UTF-8 round trip")
        void qrStampEncodesUtf8() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("日本語 café ✓");
            req.setFontSize(200f);
            req.setOpacity(1f);
            assertThat(stampAndDecodeQr(req)).isEqualTo("日本語 café ✓");
        }

        @Test
        @DisplayName("a rotated QR code still decodes")
        void rotatedQrStampDecodes() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("https://stirlingpdf.com/@filename");
            req.setFontSize(200f);
            req.setRotation(90f);
            req.setOpacity(1f);
            assertThat(stampAndDecodeQr(req)).isEqualTo("https://stirlingpdf.com/input");
        }

        @Test
        @DisplayName("QR content whose placeholders resolve to nothing is rejected")
        void rejectsContentExpandingToBlank() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("@author");
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("must be provided");
        }

        @Test
        @DisplayName("draws a QR code that decodes back to the resolved stamp text")
        void qrStampDecodesToContent() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("https://stirlingpdf.com/@filename");
            req.setFontSize(200f);
            req.setOpacity(1f);

            assertThat(stampAndDecodeQr(req)).isEqualTo("https://stirlingpdf.com/input");
        }

        @Test
        @DisplayName("blank QR content is rejected")
        void rejectsBlankContent() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("   ");
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("QR content over the length limit is rejected")
        void rejectsOverlongContent() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("a".repeat(1001));
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("QR content is limited by UTF-8 bytes, not characters")
        void rejectsMultiByteContentOverByteLimit() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("日".repeat(334)); // 1002 bytes in 334 characters
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("bytes");
        }

        @Test
        @DisplayName("a non-positive QR size falls back to the default size")
        void qrStampZeroFontSizeFallsBackToDefaultSize() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("qr");
            req.setStampText("https://stirlingpdf.com/@filename");
            req.setFontSize(0f);
            req.setOpacity(1f);

            assertThat(stampAndDecodeQr(req)).isEqualTo("https://stirlingpdf.com/input");
        }

        @Test
        @DisplayName("QR content expanded past the byte limit by placeholders is rejected")
        void rejectsExpandedContentOverByteLimit() throws Exception {
            MockMultipartFile longName =
                    new MockMultipartFile(
                            "fileInput",
                            "a".repeat(200) + ".pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            buildPdf(1));
            AddStampRequest req = baseRequest(longName);
            req.setStampType("qr");
            req.setStampText("@filename@filename@filename@filename@filename@filename");
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("bytes");
        }
    }

    @Nested
    @DisplayName("Validation and error branches")
    class Validation {

        @Test
        @DisplayName("rejects a PDF filename containing a path traversal sequence")
        void rejectsTraversalPdfName() throws Exception {
            MockMultipartFile bad =
                    new MockMultipartFile(
                            "fileInput",
                            "../evil.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            buildPdf(1));
            AddStampRequest req = baseRequest(bad);
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("rejects a PDF filename starting with a slash")
        void rejectsAbsolutePdfName() throws Exception {
            MockMultipartFile bad =
                    new MockMultipartFile(
                            "fileInput",
                            "/etc/passwd.pdf",
                            MediaType.APPLICATION_PDF_VALUE,
                            buildPdf(1));
            AddStampRequest req = baseRequest(bad);
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("image stamp type without an image file is rejected")
        void rejectsMissingImage() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("image");
            req.setStampImage(null);
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("image filename with a path traversal sequence is rejected")
        void rejectsTraversalImageName() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampType("image");
            req.setStampImage(pngImage("../evil.png"));
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("unknown stamp type is rejected with a message naming the field")
        void rejectsUnknownStampType() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(2));
            req.setStampType("neither");
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("stampType");
        }

        @Test
        @DisplayName("text stamp type without text is rejected")
        void rejectsMissingText() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampText(" ");
            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("Stamp text");
        }
    }

    @Nested
    @DisplayName("Omitted optional fields fall back to the UI defaults")
    class OmittedOptionalFields {

        @Test
        @DisplayName("only stampType and stampText stamps the PDF")
        void textStampWithOnlyRequiredFields() throws Exception {
            AddStampRequest req = new AddStampRequest();
            req.setFileInput(pdfFile(1));
            req.setStampType("text");
            req.setStampText("QA TEST");
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("customMargin given but customColor omitted still stamps")
        void textStampWithoutColour() throws Exception {
            AddStampRequest req = new AddStampRequest();
            req.setFileInput(pdfFile(1));
            req.setStampType("text");
            req.setStampText("QA TEST");
            req.setCustomMargin("10");
            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("omitted stampType is inferred from the supplied image")
        void stampTypeInferredFromImage() throws Exception {
            AddStampRequest req = new AddStampRequest();
            req.setFileInput(pdfFile(1));
            req.setStampImage(pngImage("stamp.png"));
            assertValidPdf(stampController.addStamp(req), 1);
        }
    }

    @Nested
    @DisplayName("Custom font upload")
    class CustomFont {

        private MockMultipartFile bundledFont(String originalFilename) throws IOException {
            ClassPathResource fontResource = new ClassPathResource("static/fonts/DejaVuSans.ttf");
            byte[] fontBytes;
            try (InputStream is = fontResource.getInputStream()) {
                fontBytes = is.readAllBytes();
            }
            return new MockMultipartFile("customFont", originalFilename, "font/ttf", fontBytes);
        }

        private List<String> embeddedFontNames(PDDocument document) throws IOException {
            List<String> names = new ArrayList<>();
            PDPage page = document.getPage(0);
            for (COSName fontKey : page.getResources().getFontNames()) {
                PDFont font = page.getResources().getFont(fontKey);
                if (font != null && font.getName() != null) {
                    names.add(font.getName());
                }
            }
            return names;
        }

        @Test
        @DisplayName("stamps text using an uploaded .ttf custom font and embeds it")
        void stampsTextWithCustomTtfFont() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampText("Custom Font Stamp");
            req.setCustomFont(bundledFont("DejaVuSans.ttf"));

            ResponseEntity<Resource> response = stampController.addStamp(req);
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody()).isNotNull();

            try (InputStream is = response.getBody().getInputStream();
                    PDDocument result = Loader.loadPDF(is.readAllBytes())) {
                String extracted = new PDFTextStripper().getText(result);
                assertThat(extracted).contains("Custom Font Stamp");
                assertThat(embeddedFontNames(result))
                        .anyMatch(name -> name.contains("DejaVuSans"))
                        .noneMatch(name -> name.contains("NotoSans"));
            }
        }

        @Test
        @DisplayName("accepts uppercase .TTF font extension")
        void acceptsUppercaseFontExtension() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampText("Uppercase Ext");
            req.setCustomFont(bundledFont("CUSTOM.TTF"));

            assertValidPdf(stampController.addStamp(req), 1);
        }

        @Test
        @DisplayName("empty customFont falls back to alphabet font")
        void emptyCustomFontFallsBackToAlphabet() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setStampText("Fallback Text");
            req.setCustomFont(new MockMultipartFile("customFont", "", "font/ttf", new byte[0]));

            ResponseEntity<Resource> response = stampController.addStamp(req);
            try (InputStream is = response.getBody().getInputStream();
                    PDDocument result = Loader.loadPDF(is.readAllBytes())) {
                assertThat(new PDFTextStripper().getText(result)).contains("Fallback Text");
                assertThat(embeddedFontNames(result)).anyMatch(name -> name.contains("NotoSans"));
            }
        }

        @ParameterizedTest
        @ValueSource(strings = {"font.txt", "malware.exe", "font.otf", "font.woff2", "noextension"})
        @DisplayName("rejects unsupported font file extensions")
        void rejectsInvalidExtension(String filename) throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomFont(
                    new MockMultipartFile(
                            "customFont",
                            filename,
                            MediaType.APPLICATION_OCTET_STREAM_VALUE,
                            new byte[] {1, 2, 3}));

            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @ParameterizedTest
        @ValueSource(strings = {"../evil.ttf", "/etc/evil.ttf", "dir\\evil.ttf", "   "})
        @DisplayName("rejects unsafe custom font filenames")
        void rejectsUnsafeFilename(String filename) throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomFont(
                    new MockMultipartFile(
                            "customFont", filename, "font/ttf", new byte[] {1, 2, 3}));

            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("rejects custom font files larger than the 20 MB limit")
        void rejectsOversizedFont() throws Exception {
            MultipartFile hugeFont = mock(MultipartFile.class);
            when(hugeFont.isEmpty()).thenReturn(false);
            when(hugeFont.getOriginalFilename()).thenReturn("huge.ttf");
            when(hugeFont.getSize()).thenReturn(21L * 1024 * 1024);

            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomFont(hugeFont);

            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("maximum allowed size");
        }

        @Test
        @DisplayName("rejects corrupted font bytes cleanly")
        void rejectsCorruptedFontBytes() throws Exception {
            AddStampRequest req = baseRequest(pdfFile(1));
            req.setCustomFont(
                    new MockMultipartFile(
                            "customFont",
                            "corrupted.ttf",
                            "font/ttf",
                            "not-a-valid-ttf-font".getBytes()));

            assertThatThrownBy(() -> stampController.addStamp(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("Failed to load custom font");
        }
    }
}
