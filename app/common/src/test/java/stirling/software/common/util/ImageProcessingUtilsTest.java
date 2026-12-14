package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.*;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.awt.image.DataBufferByte;
import java.awt.image.DataBufferInt;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.Test;

class ImageProcessingUtilsTest {

    @Test
    void convertColorType_greyscale_returnsGrayscaleImage() {
        BufferedImage source = new BufferedImage(10, 10, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.convertColorType(source, "greyscale");
        assertEquals(BufferedImage.TYPE_BYTE_GRAY, result.getType());
        assertEquals(10, result.getWidth());
        assertEquals(10, result.getHeight());
    }

    @Test
    void convertColorType_grayscaleSpelling_returnsGrayscaleImage() {
        BufferedImage source = new BufferedImage(10, 10, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.convertColorType(source, "grayscale");
        assertEquals(BufferedImage.TYPE_BYTE_GRAY, result.getType());
    }

    @Test
    void convertColorType_blackwhite_returnsBinaryImage() {
        BufferedImage source = new BufferedImage(10, 10, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.convertColorType(source, "blackwhite");
        assertEquals(BufferedImage.TYPE_BYTE_BINARY, result.getType());
    }

    @Test
    void convertColorType_fullColor_returnsSameImage() {
        BufferedImage source = new BufferedImage(10, 10, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.convertColorType(source, "fullcolor");
        assertSame(source, result);
    }

    @Test
    void convertColorType_unknownType_returnsSameImage() {
        BufferedImage source = new BufferedImage(10, 10, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.convertColorType(source, "something_else");
        assertSame(source, result);
    }

    @Test
    void getImageData_byteBuffer_returnsCorrectData() {
        BufferedImage image = new BufferedImage(2, 2, BufferedImage.TYPE_BYTE_GRAY);
        byte[] data = ImageProcessingUtils.getImageData(image);
        assertNotNull(data);
        assertTrue(data instanceof byte[]);
        // TYPE_BYTE_GRAY uses DataBufferByte
        assertTrue(image.getRaster().getDataBuffer() instanceof DataBufferByte);
    }

    @Test
    void getImageData_intBuffer_returnsCorrectLength() {
        BufferedImage image = new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB);
        // TYPE_INT_RGB uses DataBufferInt
        assertTrue(image.getRaster().getDataBuffer() instanceof DataBufferInt);
        byte[] data = ImageProcessingUtils.getImageData(image);
        assertNotNull(data);
        // 2x2 pixels, 4 bytes per int
        assertEquals(2 * 2 * 4, data.length);
    }

    @Test
    void getImageData_ushortBuffer_returnsRGBData() {
        // TYPE_USHORT_GRAY uses DataBufferUShort which hits the else branch
        BufferedImage image = new BufferedImage(2, 2, BufferedImage.TYPE_USHORT_GRAY);
        byte[] data = ImageProcessingUtils.getImageData(image);
        assertNotNull(data);
        // 2x2 pixels, 3 bytes per pixel (RGB)
        assertEquals(2 * 2 * 3, data.length);
    }

    @Test
    void applyOrientation_zeroRotation_returnsSameImage() {
        BufferedImage image = new BufferedImage(10, 20, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.applyOrientation(image, 0);
        assertSame(image, result);
    }

    @Test
    void applyOrientation_90degrees_returnsRotatedImage() {
        BufferedImage image = new BufferedImage(10, 20, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(Color.RED);
        g.fillRect(0, 0, 10, 20);
        g.dispose();

        BufferedImage result = ImageProcessingUtils.applyOrientation(image, 90);
        assertNotNull(result);
        // The rotated image should have non-zero dimensions
        assertTrue(result.getWidth() > 0);
        assertTrue(result.getHeight() > 0);
    }

    @Test
    void applyOrientation_180degrees_returnsRotatedImage() {
        BufferedImage image = new BufferedImage(10, 10, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.applyOrientation(image, 180);
        assertNotNull(result);
    }

    @Test
    void applyOrientation_270degrees_returnsRotatedImage() {
        BufferedImage image = new BufferedImage(10, 20, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.applyOrientation(image, 270);
        assertNotNull(result);
    }

    @Test
    void extractOrientation_jpegLittleEndianTag6_rotates90() throws IOException {
        assertEquals(90, orientationOf(jpegWithExif(true, 6)));
    }

    @Test
    void extractOrientation_jpegBigEndianTag3_rotates180() throws IOException {
        assertEquals(180, orientationOf(jpegWithExif(false, 3)));
    }

    @Test
    void extractOrientation_jpegTag8_rotates270() throws IOException {
        assertEquals(270, orientationOf(jpegWithExif(true, 8)));
    }

    @Test
    void extractOrientation_jpegLongTypedTag6_rotates90() throws IOException {
        assertEquals(90, orientationOf(jpegWithExif(true, 4, 6)));
    }

    @Test
    void extractOrientation_pngTag3_rotates180() throws IOException {
        assertEquals(180, orientationOf(pngWithExif(true, 3)));
    }

    @Test
    void extractOrientation_webpTag8_rotates270() throws IOException {
        assertEquals(270, orientationOf(webpWithExif(false, 8)));
    }

    @Test
    void extractOrientation_rawTiffTag6_rotates90() throws IOException {
        assertEquals(90, orientationOf(tiffPayload(true, 3, 6)));
    }

    @Test
    void extractOrientation_tag1AndUnknown_returnZero() throws IOException {
        assertEquals(0, orientationOf(jpegWithExif(true, 1)));
        assertEquals(0, orientationOf(jpegWithExif(true, 5)));
    }

    @Test
    void extractOrientation_noExifOrTruncated_returnsZeroWithoutThrowing() throws IOException {
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        jpeg.write(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xD9});
        assertEquals(0, orientationOf(jpeg.toByteArray()));
        byte[] truncated = new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE1, 0x00};
        assertEquals(0, orientationOf(truncated));
        assertEquals(0, orientationOf(new byte[0]));
        assertEquals(0, orientationOf("not an image".getBytes(StandardCharsets.UTF_8)));
    }

    private static double orientationOf(byte[] data) throws IOException {
        return ImageProcessingUtils.extractImageOrientation(new ByteArrayInputStream(data));
    }

    private static byte[] jpegWithExif(boolean le, int tag) throws IOException {
        return jpegWithExif(le, 3, tag);
    }

    private static byte[] jpegWithExif(boolean le, int type, int tag) throws IOException {
        byte[] payload = concat(ascii("Exif\u0000\u0000"), tiffPayload(le, type, tag));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE1});
        out.write((payload.length + 2) >> 8);
        out.write(payload.length + 2);
        out.write(payload);
        out.write(new byte[] {(byte) 0xFF, (byte) 0xD9});
        return out.toByteArray();
    }

    private static byte[] pngWithExif(boolean le, int tag) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(new byte[] {(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A});
        pngChunk(out, "IHDR", new byte[13]);
        pngChunk(out, "eXIf", tiffPayload(le, 3, tag));
        pngChunk(out, "IEND", new byte[0]);
        return out.toByteArray();
    }

    private static void pngChunk(ByteArrayOutputStream out, String type, byte[] data)
            throws IOException {
        out.write((data.length >> 24) & 0xFF);
        out.write((data.length >> 16) & 0xFF);
        out.write((data.length >> 8) & 0xFF);
        out.write(data.length & 0xFF);
        out.write(ascii(type));
        out.write(data);
        out.write(new byte[4]); // CRC ignored by the reader
    }

    private static byte[] webpWithExif(boolean le, int tag) throws IOException {
        byte[] payload = tiffPayload(le, 3, tag);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(ascii("RIFF"));
        int riffSize = 4 + 8 + payload.length + (payload.length & 1);
        out.write(riffSize & 0xFF);
        out.write((riffSize >> 8) & 0xFF);
        out.write((riffSize >> 16) & 0xFF);
        out.write((riffSize >> 24) & 0xFF);
        out.write(ascii("WEBP"));
        out.write(ascii("EXIF"));
        out.write(payload.length & 0xFF);
        out.write((payload.length >> 8) & 0xFF);
        out.write((payload.length >> 16) & 0xFF);
        out.write((payload.length >> 24) & 0xFF);
        out.write(payload);
        if ((payload.length & 1) == 1) {
            out.write(0);
        }
        return out.toByteArray();
    }

    /** Minimal TIFF: header + IFD0 with a single Orientation entry, next-IFD 0. */
    private static byte[] tiffPayload(boolean le, int type, int tag) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (le) {
            out.write(ascii("II"));
            putShort(out, 42, le);
            putInt(out, 8, le);
            putShort(out, 1, le);
            putShort(out, 0x0112, le);
            putShort(out, type, le);
            putInt(out, 1, le);
            putInt(out, tag, le);
            putInt(out, 0, le);
        } else {
            out.write(ascii("MM"));
            putShort(out, 42, le);
            putInt(out, 8, le);
            putShort(out, 1, le);
            putShort(out, 0x0112, le);
            putShort(out, type, le);
            putInt(out, 1, le);
            putShort(out, tag, le);
            out.write(new byte[2]);
            putInt(out, 0, le);
        }
        return out.toByteArray();
    }

    private static void putShort(ByteArrayOutputStream out, int value, boolean le) {
        if (le) {
            out.write(value & 0xFF);
            out.write((value >> 8) & 0xFF);
        } else {
            out.write((value >> 8) & 0xFF);
            out.write(value & 0xFF);
        }
    }

    private static void putInt(ByteArrayOutputStream out, int value, boolean le) {
        if (le) {
            for (int i = 0; i < 4; i++) {
                out.write((value >> (8 * i)) & 0xFF);
            }
        } else {
            for (int i = 24; i >= 0; i -= 8) {
                out.write((value >> i) & 0xFF);
            }
        }
    }

    private static byte[] ascii(String s) {
        return s.getBytes(StandardCharsets.US_ASCII);
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] combined = new byte[a.length + b.length];
        System.arraycopy(a, 0, combined, 0, a.length);
        System.arraycopy(b, 0, combined, a.length, b.length);
        return combined;
    }
}
