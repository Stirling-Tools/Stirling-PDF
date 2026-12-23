package stirling.software.common.util;

import java.awt.geom.AffineTransform;
import java.awt.image.*;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.Iterator;
import java.util.Locale;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;

import org.springframework.web.multipart.MultipartFile;

import com.drew.imaging.ImageMetadataReader;
import com.drew.imaging.ImageProcessingException;
import com.drew.metadata.Metadata;
import com.drew.metadata.MetadataException;
import com.drew.metadata.exif.ExifIFD0Directory;

import lombok.extern.slf4j.Slf4j;

@Slf4j
public class ImageProcessingUtils {

    static BufferedImage convertColorType(BufferedImage sourceImage, String colorType) {
        return switch (colorType) {
            case "greyscale", "grayscale" -> {
                BufferedImage convertedImage =
                        new BufferedImage(
                                sourceImage.getWidth(),
                                sourceImage.getHeight(),
                                BufferedImage.TYPE_BYTE_GRAY);
                convertedImage.getGraphics().drawImage(sourceImage, 0, 0, null);
                yield convertedImage;
            }
            case "blackwhite" -> {
                BufferedImage convertedImage =
                        new BufferedImage(
                                sourceImage.getWidth(),
                                sourceImage.getHeight(),
                                BufferedImage.TYPE_BYTE_BINARY);
                convertedImage.getGraphics().drawImage(sourceImage, 0, 0, null);
                yield convertedImage;
            }
            default -> sourceImage;
        };
    }

    public static byte[] getImageData(BufferedImage image) {
        DataBuffer dataBuffer = image.getRaster().getDataBuffer();
        if (dataBuffer instanceof DataBufferByte dataBufferByte) {
            return dataBufferByte.getData();
        } else if (dataBuffer instanceof DataBufferInt dataBufferInt) {
            int[] intData = dataBufferInt.getData();
            ByteBuffer byteBuffer = ByteBuffer.allocate(intData.length * 4);
            byteBuffer.asIntBuffer().put(intData);
            return byteBuffer.array();
        } else {
            int width = image.getWidth();
            int height = image.getHeight();
            int[] pixels = new int[width * height];

            image.getRGB(0, 0, width, height, pixels, 0, width);

            byte[] data = new byte[width * height * 3];
            int index = 0;
            for (int rgb : pixels) {
                data[index++] = (byte) ((rgb >> 16) & 0xFF); // Red
                data[index++] = (byte) ((rgb >> 8) & 0xFF); // Green
                data[index++] = (byte) (rgb & 0xFF); // Blue
            }
            return data;
        }
    }

    /**
     * Returns the EXIF orientation (1-8), or 1 when it is absent, invalid or unreadable. Cameras
     * write the tag to IFD0, the main image's directory, not the Exif sub-IFD.
     */
    public static int extractImageOrientation(InputStream is) throws IOException {
        try {
            Metadata metadata = ImageMetadataReader.readMetadata(is);
            ExifIFD0Directory directory = metadata.getFirstDirectoryOfType(ExifIFD0Directory.class);
            if (directory == null || !directory.containsTag(ExifIFD0Directory.TAG_ORIENTATION)) {
                return 1;
            }
            int orientation = directory.getInt(ExifIFD0Directory.TAG_ORIENTATION);
            if (orientation < 1 || orientation > 8) {
                log.warn("Unknown orientation tag: {}", orientation);
                return 1;
            }
            return orientation;
        } catch (ImageProcessingException | MetadataException e) {
            return 1;
        }
    }

    /**
     * Returns {@code image} itself for orientation 1 or an unknown value; otherwise a new upright
     * image, with width and height swapped for orientations 5-8. Rasters the transform cannot
     * handle (floating-point samples) are returned unrotated rather than failing the conversion.
     */
    public static BufferedImage applyOrientation(BufferedImage image, int exifOrientation) {
        int w = image.getWidth();
        int h = image.getHeight();
        // Each matrix maps a stored pixel to its upright position with the result's origin at 0,0.
        AffineTransform transform =
                switch (exifOrientation) {
                    case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0);
                    case 3 -> new AffineTransform(-1, 0, 0, -1, w, h);
                    case 4 -> new AffineTransform(1, 0, 0, -1, 0, h);
                    case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
                    case 6 -> new AffineTransform(0, 1, -1, 0, h, 0);
                    case 7 -> new AffineTransform(0, -1, -1, 0, h, w);
                    case 8 -> new AffineTransform(0, -1, 1, 0, 0, w);
                    default -> null;
                };
        if (transform == null) {
            return image;
        }
        // Nearest neighbour keeps quarter turns and flips lossless.
        AffineTransformOp op =
                new AffineTransformOp(transform, AffineTransformOp.TYPE_NEAREST_NEIGHBOR);
        try {
            return op.filter(image, null);
        } catch (ImagingOpException e) {
            log.warn("Cannot apply EXIF orientation {}: {}", exifOrientation, e.getMessage());
            return image;
        }
    }

    public static BufferedImage loadImageWithExifOrientation(MultipartFile file)
            throws IOException {
        BufferedImage image = null;
        String filename = file.getOriginalFilename();

        if (filename != null && filename.toLowerCase(Locale.ROOT).endsWith(".psd")) {
            // For PSD files, try explicit ImageReader
            Iterator<ImageReader> readers = ImageIO.getImageReadersByFormatName("PSD");
            if (readers.hasNext()) {
                ImageReader reader = readers.next();
                try (InputStream in = file.getInputStream();
                        ImageInputStream iis = ImageIO.createImageInputStream(in)) {
                    reader.setInput(iis);
                    image = reader.read(0);
                } finally {
                    reader.dispose();
                }
            }
            if (image == null) {
                throw new IOException(
                        "Unable to read image from file: "
                                + filename
                                + ". Supported PSD formats: RGB/CMYK/Gray 8-32 bit, RLE/ZIP"
                                + " compression");
            }
        } else {
            // For non-PSD files, use standard ImageIO
            try (InputStream in = file.getInputStream()) {
                image = ImageIO.read(in);
            }
        }

        if (image == null) {
            throw ExceptionUtils.createImageReadException(filename);
        }

        try (InputStream in = file.getInputStream()) {
            return applyOrientation(image, extractImageOrientation(in));
        }
    }
}
