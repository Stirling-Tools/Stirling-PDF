package stirling.software.SPDF.service.ocr;

import static org.bytedeco.leptonica.global.leptonica.pixConvertTo1;
import static org.bytedeco.leptonica.global.leptonica.pixCreate;
import static org.bytedeco.leptonica.global.leptonica.pixDestroy;
import static org.bytedeco.leptonica.global.leptonica.pixGetData;
import static org.bytedeco.leptonica.global.leptonica.pixGetDepth;
import static org.bytedeco.leptonica.global.leptonica.pixGetHeight;
import static org.bytedeco.leptonica.global.leptonica.pixGetWidth;
import static org.bytedeco.leptonica.global.leptonica.pixGetWpl;

import java.awt.image.BufferedImage;
import java.awt.image.DataBufferByte;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.MemoryCacheImageOutputStream;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.graphics.image.CCITTFactory;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.bytedeco.javacpp.IntPointer;
import org.bytedeco.leptonica.PIX;

import lombok.extern.slf4j.Slf4j;

import stirling.software.officeconvert.lineart.LineArt;

/**
 * Moves page pixels between pdfium's RGBA output, Leptonica and Java images. Leptonica packs each
 * 32-bit word with the leftmost pixel in the most significant byte, and stores RGB as 0xRRGGBB00,
 * so pages are copied word by word rather than through an encoded file.
 */
@Slf4j
final class OcrPageImages {

    /** Line art's encoders, kept to the image as it is: it is already 1-bit. */
    private static final LineArt.Options BILEVEL_OPTIONS =
            LineArt.Options.defaults()
                    .method(LineArt.Method.FIXED)
                    .codec(LineArt.Codec.SMALLEST)
                    .inkColour(false);

    private OcrPageImages() {}

    /** A replacement page image, already encoded off the PDFBox thread. */
    record Encoded(byte[] jpeg, ImageStream bilevel) {}

    /**
     * An encoded image's raw data and the dictionary entries that describe it, built in a scratch
     * document so it can be encoded on a worker thread and added to the output on the PDFBox one.
     * Every entry is a direct object, so it does not depend on the scratch document.
     */
    record ImageStream(byte[] data, Map<COSName, COSBase> entries) {

        PDImageXObject toImage(PDDocument document) throws IOException {
            COSStream stream = document.getDocument().createCOSStream();
            entries.forEach(stream::setItem);
            try (OutputStream out = stream.createRawOutputStream()) {
                out.write(data);
            }
            return new PDImageXObject(new PDStream(stream), null);
        }
    }

    /** pdfium leaves transparent areas unpainted, so alpha is composited onto white. */
    static byte[] luma(byte[] rgba, int width, int height) {
        byte[] gray = new byte[width * height];
        for (int i = 0, p = 0; i < gray.length; i++, p += 4) {
            int a = rgba[p + 3] & 0xff;
            int v =
                    ((rgba[p] & 0xff) * 299
                                    + (rgba[p + 1] & 0xff) * 587
                                    + (rgba[p + 2] & 0xff) * 114)
                            / 1000;
            gray[i] = (byte) ((v * a + 255 * (255 - a)) / 255);
        }
        return gray;
    }

    /** A PDFBox render: greyscale stays 8 bpp, anything else becomes 32 bpp RGB. */
    static PIX fromImage(BufferedImage image) {
        int width = image.getWidth();
        int height = image.getHeight();
        boolean gray = image.getType() == BufferedImage.TYPE_BYTE_GRAY;
        PIX pix = pixCreate(width, height, gray ? 8 : 32);
        if (pix == null) return null;
        int wpl = pixGetWpl(pix);
        IntPointer data = pixGetData(pix);
        int[] words = new int[wpl];
        byte[] grayRow = gray ? new byte[width] : null;
        int[] argbRow = gray ? null : new int[width];
        for (int y = 0; y < height; y++) {
            if (gray) {
                Arrays.fill(words, 0);
                image.getRaster().getDataElements(0, y, width, 1, grayRow);
                for (int x = 0; x < width; x++) {
                    words[x >> 2] |= (grayRow[x] & 0xff) << (24 - 8 * (x & 3));
                }
            } else {
                image.getRGB(0, y, width, 1, argbRow, 0, width);
                for (int x = 0; x < width; x++) words[x] = argbRow[x] << 8;
            }
            data.position((long) y * wpl).put(words, 0, wpl);
        }
        return pix;
    }

    static PIX grayPix(byte[] gray, int width, int height) {
        PIX pix = pixCreate(width, height, 8);
        if (pix == null) return null;
        int wpl = pixGetWpl(pix);
        IntPointer data = pixGetData(pix);
        int[] words = new int[wpl];
        for (int y = 0; y < height; y++) {
            Arrays.fill(words, 0);
            int row = y * width;
            for (int x = 0; x < width; x++) {
                words[x >> 2] |= (gray[row + x] & 0xff) << (24 - 8 * (x & 3));
            }
            data.position((long) y * wpl).put(words, 0, wpl);
        }
        return pix;
    }

    static PIX rgbPix(byte[] rgba, int width, int height) {
        PIX pix = pixCreate(width, height, 32);
        if (pix == null) return null;
        int wpl = pixGetWpl(pix);
        IntPointer data = pixGetData(pix);
        int[] words = new int[wpl];
        for (int y = 0; y < height; y++) {
            for (int x = 0, p = y * width * 4; x < width; x++, p += 4) {
                int a = rgba[p + 3] & 0xff;
                int r = ((rgba[p] & 0xff) * a + 255 * (255 - a)) / 255;
                int g = ((rgba[p + 1] & 0xff) * a + 255 * (255 - a)) / 255;
                int b = ((rgba[p + 2] & 0xff) * a + 255 * (255 - a)) / 255;
                words[x] = (r << 24) | (g << 16) | (b << 8);
            }
            data.position((long) y * wpl).put(words, 0, wpl);
        }
        return pix;
    }

    /** Back to a Java image, for when the page itself is replaced by what was OCRed. */
    static BufferedImage toImage(PIX pix) {
        int width = pixGetWidth(pix);
        int height = pixGetHeight(pix);
        int depth = pixGetDepth(pix);
        int wpl = pixGetWpl(pix);
        IntPointer data = pixGetData(pix);
        int[] words = new int[wpl];
        if (depth == 8) {
            BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_GRAY);
            byte[] row = new byte[width];
            for (int y = 0; y < height; y++) {
                data.position((long) y * wpl).get(words, 0, wpl);
                for (int x = 0; x < width; x++) {
                    row[x] = (byte) (words[x >> 2] >>> (24 - 8 * (x & 3)));
                }
                image.getRaster().setDataElements(0, y, width, 1, row);
            }
            return image;
        }
        if (depth != 32) {
            throw new IllegalArgumentException("Unsupported page depth " + depth);
        }
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        int[] row = new int[width];
        for (int y = 0; y < height; y++) {
            data.position((long) y * wpl).get(words, 0, wpl);
            for (int x = 0; x < width; x++) row[x] = words[x] >>> 8;
            image.setRGB(0, y, width, 1, row, 0, width);
        }
        return image;
    }

    /** A 1-bit replacement for a black-and-white scan: {@code pix} thresholded at mid grey. */
    static Encoded bilevel(PIX pix) throws IOException {
        PIX binary = pixConvertTo1(pix, 128);
        if (binary == null) throw new IOException("Could not threshold the page");
        try {
            return new Encoded(null, bilevelStream(toBinaryImage(binary)));
        } finally {
            pixDestroy(binary);
        }
    }

    /**
     * A 1-bit image encoded as JBIG2 by office-convert's line art when that is smaller, as CCITT G4
     * otherwise or when line art fails. Line art only converts whole documents, so the image goes
     * through a scratch one-page document.
     */
    static ImageStream bilevelStream(BufferedImage binary) throws IOException {
        try (PDDocument scratch = new PDDocument()) {
            PDImageXObject image = CCITTFactory.createFromImage(scratch, binary);
            ImageStream ccitt = copy(image.getCOSObject());
            PDPage page = new PDPage(new PDRectangle(binary.getWidth(), binary.getHeight()));
            scratch.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(scratch, page)) {
                content.drawImage(image, 0, 0, binary.getWidth(), binary.getHeight());
            }
            try {
                LineArt.convert(scratch, BILEVEL_OPTIONS);
            } catch (InterruptedIOException stopped) {
                throw stopped;
            } catch (IOException | RuntimeException e) {
                log.debug("Line art could not encode a page image; keeping CCITT G4", e);
                return ccitt;
            }
            ImageStream encoded = copy(image.getCOSObject());
            return encoded.entries().values().stream().allMatch(OcrPageImages::direct)
                    ? encoded
                    : ccitt;
        }
    }

    private static ImageStream copy(COSStream stream) throws IOException {
        Map<COSName, COSBase> entries = new LinkedHashMap<>();
        for (Map.Entry<COSName, COSBase> entry : stream.entrySet()) {
            if (!COSName.LENGTH.equals(entry.getKey()))
                entries.put(entry.getKey(), entry.getValue());
        }
        try (InputStream in = stream.createRawInputStream()) {
            return new ImageStream(in.readAllBytes(), entries);
        }
    }

    /** Whether {@code value} holds no stream or reference into the document it came from. */
    private static boolean direct(COSBase value) {
        if (value instanceof COSStream || value instanceof COSObject) return false;
        if (value instanceof COSArray array) {
            for (COSBase item : array) if (!direct(item)) return false;
        } else if (value instanceof COSDictionary dictionary) {
            for (COSBase item : dictionary.getValues()) if (!direct(item)) return false;
        }
        return true;
    }

    /** A 1 bpp Leptonica image (1 is black) as a Java binary image (0 is black). */
    static BufferedImage toBinaryImage(PIX pix) {
        int width = pixGetWidth(pix);
        int height = pixGetHeight(pix);
        int wpl = pixGetWpl(pix);
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_BINARY);
        byte[] out = ((DataBufferByte) image.getRaster().getDataBuffer()).getData();
        int stride = (width + 7) / 8;
        IntPointer data = pixGetData(pix);
        int[] words = new int[wpl];
        for (int y = 0; y < height; y++) {
            data.position((long) y * wpl).get(words, 0, wpl);
            for (int b = 0; b < stride; b++) {
                out[y * stride + b] = (byte) ~(words[b >> 2] >>> (24 - 8 * (b & 3)));
            }
        }
        return image;
    }

    /**
     * Picks the encoding OCRmyPDF would: 1-bit for black-and-white pages, greyscale JPEG for grey
     * ones, colour JPEG otherwise, so a rasterised text page stays smaller than its source.
     */
    static Encoded encode(BufferedImage image) throws IOException {
        int width = image.getWidth();
        int height = image.getHeight();
        boolean color = false;
        long extremes = 0;
        int[] row = new int[width];
        for (int y = 0; y < height && !color; y++) {
            image.getRGB(0, y, width, 1, row, 0, width);
            for (int x = 0; x < width; x++) {
                int r = (row[x] >> 16) & 0xff, g = (row[x] >> 8) & 0xff, b = row[x] & 0xff;
                if (Math.abs(r - g) > 8 || Math.abs(g - b) > 8 || Math.abs(r - b) > 8) {
                    color = true;
                    break;
                }
                if (g < 40 || g > 215) extremes++;
            }
        }
        if (!color && extremes >= (long) width * height * 995 / 1000) {
            BufferedImage bilevel =
                    new BufferedImage(width, height, BufferedImage.TYPE_BYTE_BINARY);
            bilevel.getGraphics().drawImage(image, 0, 0, null);
            return new Encoded(null, bilevelStream(bilevel));
        }
        BufferedImage target = image;
        if (!color && image.getType() != BufferedImage.TYPE_BYTE_GRAY) {
            target = new BufferedImage(width, height, BufferedImage.TYPE_BYTE_GRAY);
            target.getGraphics().drawImage(image, 0, 0, null);
        }
        return new Encoded(jpeg(target, 0.85f), null);
    }

    private static byte[] jpeg(BufferedImage image, float quality) throws IOException {
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (MemoryCacheImageOutputStream stream = new MemoryCacheImageOutputStream(out)) {
            writer.setOutput(stream);
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(quality);
            writer.write(null, new IIOImage(image, null, null), param);
        } finally {
            writer.dispose();
        }
        return out.toByteArray();
    }
}
