package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.*;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.junit.jupiter.api.Test;

class PdfIOUtilsTest {

    @Test
    void saveCompressingUncompressedStreams_shrinksRawStreamsAndStaysValid() throws IOException {
        byte[] repeatedComment =
                ("% " + "A".repeat(200) + "\n").repeat(200).getBytes(StandardCharsets.US_ASCII);
        byte[] rawPdf;
        try (PDDocument doc = new PDDocument()) {
            for (int i = 0; i < 6; i++) {
                PDPage page = new PDPage(PDRectangle.A4);
                COSStream stream = new COSStream();
                try (OutputStream rawOut = stream.createRawOutputStream()) {
                    rawOut.write(repeatedComment);
                }
                page.getCOSObject().setItem(COSName.CONTENTS, stream);
                doc.addPage(page);
            }
            ByteArrayOutputStream rawBaos = new ByteArrayOutputStream();
            doc.save(rawBaos);
            rawPdf = rawBaos.toByteArray();
        }

        byte[] compressedPdf;
        try (PDDocument reloaded = Loader.loadPDF(rawPdf);
                ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PdfIOUtils.saveCompressingUncompressedStreams(reloaded, out);
            compressedPdf = out.toByteArray();
        }

        assertTrue(
                compressedPdf.length < rawPdf.length / 4,
                "Expected raw-stream PDF to shrink dramatically");

        try (PDDocument verified = Loader.loadPDF(compressedPdf)) {
            assertEquals(6, verified.getNumberOfPages());
            for (int i = 0; i < 6; i++) {
                COSStream s =
                        (COSStream)
                                verified.getPage(i)
                                        .getCOSObject()
                                        .getDictionaryObject(COSName.CONTENTS);
                assertEquals(COSName.FLATE_DECODE, s.getItem(COSName.FILTER));
                assertArrayEquals(
                        repeatedComment, verified.getPage(i).getContents().readAllBytes());
            }
        }
    }

    @Test
    void isEligibleForFastPageTransfer_checksCatalogStructures() throws IOException {
        try (PDDocument plain = new PDDocument()) {
            plain.addPage(new PDPage(PDRectangle.A4));
            assertTrue(PdfIOUtils.isEligibleForFastPageTransfer(plain));

            PDDocumentOutline outline = new PDDocumentOutline();
            PDOutlineItem item = new PDOutlineItem();
            item.setTitle("Chapter 1");
            outline.addLast(item);
            plain.getDocumentCatalog().setDocumentOutline(outline);
            assertFalse(PdfIOUtils.isEligibleForFastPageTransfer(plain));
        }

        try (PDDocument withForm = new PDDocument()) {
            withForm.addPage(new PDPage(PDRectangle.A4));
            withForm.getDocumentCatalog().setAcroForm(new PDAcroForm(withForm));
            assertFalse(PdfIOUtils.isEligibleForFastPageTransfer(withForm));
        }
    }

    @Test
    void materializeInheritedPageAttributes_copiesParentMediaBoxAndRotation() throws IOException {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage();
            doc.addPage(page);
            page.getCOSObject().removeItem(COSName.MEDIA_BOX);
            page.getCOSObject().removeItem(COSName.ROTATE);
            doc.getPages()
                    .getCOSObject()
                    .setItem(COSName.MEDIA_BOX, PDRectangle.LETTER.getCOSArray());
            doc.getPages().getCOSObject().setInt(COSName.ROTATE, 90);

            assertNull(page.getCOSObject().getItem(COSName.MEDIA_BOX));
            assertNull(page.getCOSObject().getItem(COSName.ROTATE));

            PdfIOUtils.materializeInheritedPageAttributes(page);

            assertInstanceOf(COSArray.class, page.getCOSObject().getItem(COSName.MEDIA_BOX));
            assertEquals(90, page.getCOSObject().getInt(COSName.ROTATE));
        }
    }
}
