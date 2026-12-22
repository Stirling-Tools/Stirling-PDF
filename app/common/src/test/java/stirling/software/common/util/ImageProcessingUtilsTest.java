package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.*;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.awt.image.DataBufferByte;
import java.awt.image.DataBufferInt;
import java.io.IOException;
import java.io.InputStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.mock.web.MockMultipartFile;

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
    void applyOrientation_normalOrientation_returnsSameImage() {
        BufferedImage image = new BufferedImage(10, 20, BufferedImage.TYPE_INT_RGB);
        BufferedImage result = ImageProcessingUtils.applyOrientation(image, 1);
        assertSame(image, result);
    }

    /**
     * Stored image is 3x2 with a marker in its top-left pixel. Expected values are where that pixel
     * sits once the image is shown upright, and the upright size.
     */
    @ParameterizedTest
    @CsvSource({
        "2, 3, 2, 2, 0",
        "3, 3, 2, 2, 1",
        "4, 3, 2, 0, 1",
        "5, 2, 3, 0, 0",
        "6, 2, 3, 1, 0",
        "7, 2, 3, 1, 2",
        "8, 2, 3, 0, 2"
    })
    void applyOrientation_movesTopLeftPixelToUprightPosition(
            int orientation, int width, int height, int markerX, int markerY) {
        BufferedImage image = new BufferedImage(3, 2, BufferedImage.TYPE_INT_RGB);
        image.setRGB(0, 0, Color.RED.getRGB());

        BufferedImage result = ImageProcessingUtils.applyOrientation(image, orientation);

        assertEquals(width, result.getWidth());
        assertEquals(height, result.getHeight());
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                int expected = (x == markerX && y == markerY) ? Color.RED.getRGB() : 0xFF000000;
                assertEquals(expected, result.getRGB(x, y) | 0xFF000000, "pixel " + x + "," + y);
            }
        }
    }

    @Test
    void extractImageOrientation_readsTagWrittenByCameras() throws IOException {
        try (InputStream in = getClass().getResourceAsStream("/images/exif-orientation-6.jpg")) {
            assertEquals(6, ImageProcessingUtils.extractImageOrientation(in));
        }
    }

    @Test
    void extractImageOrientation_noExif_returnsNormal() throws IOException {
        try (InputStream in = getClass().getResourceAsStream("/images/no-exif.jpg")) {
            assertEquals(1, ImageProcessingUtils.extractImageOrientation(in));
        }
    }

    @Test
    void loadImageWithExifOrientation_rotatesTaggedJpegUpright() throws IOException {
        byte[] bytes;
        try (InputStream in = getClass().getResourceAsStream("/images/exif-orientation-6.jpg")) {
            bytes = in.readAllBytes();
        }
        MockMultipartFile file =
                new MockMultipartFile("fileInput", "photo.jpg", "image/jpeg", bytes);

        BufferedImage result = ImageProcessingUtils.loadImageWithExifOrientation(file);

        // Stored 4x2, tagged to be shown turned a quarter clockwise.
        assertEquals(2, result.getWidth());
        assertEquals(4, result.getHeight());
    }
}
