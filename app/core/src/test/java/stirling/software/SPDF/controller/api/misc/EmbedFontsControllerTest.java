package stirling.software.SPDF.controller.api.misc;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDMarkInfo;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDStructureElement;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDStructureTreeRoot;
import org.apache.pdfbox.pdmodel.documentinterchange.markedcontent.PDPropertyList;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.officeconvert.pdfa.FontEmbedder;

class EmbedFontsControllerTest {

    private static final String TEXT = "Stirling embeds this";

    private final CustomPDFDocumentFactory pdfDocumentFactory =
            mock(CustomPDFDocumentFactory.class);
    private final EmbedFontsController controller = new EmbedFontsController(pdfDocumentFactory);

    @Test
    void embedsAStandardFontWithoutTouchingTagsOrContent() throws IOException {
        byte[] input = taggedHelveticaPdf();
        PDFFile request = request(input);
        when(pdfDocumentFactory.load(any(PDFFile.class))).thenReturn(Loader.loadPDF(input));

        ResponseEntity<Resource> response = controller.embedFonts(request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        try (PDDocument output = Loader.loadPDF(response.getBody().getContentAsByteArray())) {
            PDPage page = output.getPage(0);
            PDFont font = page.getResources().getFont(COSName.getPDFName("F1"));
            assertTrue(font.isEmbedded(), "Helvetica should now be embedded");

            PDStructureTreeRoot root = output.getDocumentCatalog().getStructureTreeRoot();
            assertNotNull(root, "the structure tree must survive");
            PDStructureElement document = (PDStructureElement) root.getKids().get(0);
            PDStructureElement paragraph = (PDStructureElement) document.getKids().get(0);
            assertEquals("P", paragraph.getStructureType());
            assertEquals(0, paragraph.getCOSObject().getInt(COSName.K));

            String content =
                    new String(page.getContents().readAllBytes(), StandardCharsets.ISO_8859_1);
            assertTrue(content.contains("/MCID 0"), "marked content must survive: " + content);
            assertEquals(TEXT, new PDFTextStripper().getText(output).strip());
        }
    }

    @Test
    void refusesWhenAStandInWouldBlankCharacters() throws IOException {
        byte[] input = taggedHelveticaPdf();
        when(pdfDocumentFactory.load(any(PDFFile.class))).thenReturn(Loader.loadPDF(input));

        try (MockedStatic<FontEmbedder> embedder = mockStatic(FontEmbedder.class)) {
            embedder.when(() -> FontEmbedder.embedMissing(any(PDDocument.class)))
                    .thenReturn(
                            new FontEmbedder.Result(
                                    List.of("Rare as Sans"), List.of(), List.of("Rare as Sans")));

            IllegalArgumentException error =
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> controller.embedFonts(request(input)));
            assertTrue(error.getMessage().contains("Rare as Sans"), error.getMessage());
        }
    }

    @Test
    void refusesWhenNothingCouldBeEmbedded() throws IOException {
        byte[] input = taggedHelveticaPdf();
        when(pdfDocumentFactory.load(any(PDFFile.class))).thenReturn(Loader.loadPDF(input));

        try (MockedStatic<FontEmbedder> embedder = mockStatic(FontEmbedder.class)) {
            embedder.when(() -> FontEmbedder.embedMissing(any(PDDocument.class)))
                    .thenReturn(new FontEmbedder.Result(List.of(), List.of("Rare: no stand-in")));

            IllegalArgumentException error =
                    assertThrows(
                            IllegalArgumentException.class,
                            () -> controller.embedFonts(request(input)));
            assertTrue(error.getMessage().contains("Rare: no stand-in"), error.getMessage());
        }
    }

    private static PDFFile request(byte[] pdf) {
        PDFFile request = new PDFFile();
        request.setFileInput(
                new MockMultipartFile("fileInput", "tagged.pdf", "application/pdf", pdf));
        return request;
    }

    /** One paragraph of unembedded Helvetica, tagged as P under Document with MCID 0. */
    private static byte[] taggedHelveticaPdf() throws IOException {
        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            COSDictionary properties = new COSDictionary();
            properties.setInt(COSName.MCID, 0);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.beginMarkedContent(COSName.P, PDPropertyList.create(properties));
                content.beginText();
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                content.newLineAtOffset(72, 720);
                content.showText(TEXT);
                content.endText();
                content.endMarkedContent();
            }

            PDStructureTreeRoot root = new PDStructureTreeRoot();
            PDStructureElement documentElement = new PDStructureElement("Document", root);
            PDStructureElement paragraph = new PDStructureElement("P", documentElement);
            paragraph.setPage(page);
            paragraph.getCOSObject().setInt(COSName.K, 0);
            documentElement.appendKid(paragraph);
            root.appendKid(documentElement);
            document.getDocumentCatalog().setStructureTreeRoot(root);
            PDMarkInfo markInfo = new PDMarkInfo();
            markInfo.setMarked(true);
            document.getDocumentCatalog().setMarkInfo(markInfo);

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            document.save(out);
            return out.toByteArray();
        }
    }
}
