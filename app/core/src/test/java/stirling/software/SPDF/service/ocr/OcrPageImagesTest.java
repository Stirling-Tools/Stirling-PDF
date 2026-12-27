package stirling.software.SPDF.service.ocr;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.IOException;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.junit.jupiter.api.Test;

class OcrPageImagesTest {

    @Test
    void blackAndWhitePagesAreStoredAsJbig2PixelForPixel() throws IOException {
        BufferedImage page = new BufferedImage(1700, 2200, BufferedImage.TYPE_BYTE_BINARY);
        Graphics2D g = page.createGraphics();
        g.setColor(Color.WHITE);
        g.fillRect(0, 0, page.getWidth(), page.getHeight());
        g.setColor(Color.BLACK);
        g.setFont(new Font(Font.SERIF, Font.PLAIN, 40));
        for (int line = 0; line < 30; line++) {
            g.drawString(
                    "Supplier lead times are still volatile, line " + line, 150, 200 + line * 60);
        }
        g.dispose();

        OcrPageImages.ImageStream stream = OcrPageImages.bilevelStream(page);

        assertEquals(COSName.JBIG2_DECODE, stream.entries().get(COSName.FILTER));
        try (PDDocument document = new PDDocument()) {
            BufferedImage decoded = stream.toImage(document).getImage();
            long different = 0;
            for (int y = 0; y < page.getHeight(); y++) {
                for (int x = 0; x < page.getWidth(); x++) {
                    if ((page.getRGB(x, y) & 0xffffff) != (decoded.getRGB(x, y) & 0xffffff)) {
                        different++;
                    }
                }
            }
            assertEquals(0, different, "pixels that differ from the page");
        }
    }
}
