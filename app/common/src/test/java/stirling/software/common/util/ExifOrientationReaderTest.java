package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.OptionalInt;

import org.junit.jupiter.api.Test;

class ExifOrientationReaderTest {

    @Test
    void readsJpegOrientationValues() throws Exception {
        for (int[] pair : new int[][] {{1, 0}, {3, 180}, {6, 90}, {8, 270}}) {
            byte[] jpeg = jpegWithExif(tiff(pair[0], false));
            assertEquals(
                    pair[0], ExifOrientationReader.readOrientationTag(bytes(jpeg)).orElseThrow());
            assertEquals(pair[1], ImageProcessingUtils.extractImageOrientation(bytes(jpeg)));
        }
    }

    @Test
    void skipsNonExifApp1BeforeExifSegment() throws Exception {
        byte[] xmp = "http://ns.adobe.com/xap/1.0/\0<x/>".getBytes(StandardCharsets.US_ASCII);
        byte[] jpeg =
                concat(jpegSegment(0xE1, xmp), jpegSegment(0xE1, exifPayload(tiff(6, false))));
        byte[] full = concat(jpegSoi(), jpeg, new byte[] {(byte) 0xFF, (byte) 0xD9});
        assertEquals(90, ImageProcessingUtils.extractImageOrientation(bytes(full)));
    }

    @Test
    void returnsZeroForUnknownMissingOrMalformedOrientation() throws Exception {
        assertEquals(
                0,
                ImageProcessingUtils.extractImageOrientation(bytes(jpegWithExif(tiff(2, false)))));
        assertEquals(
                0, ImageProcessingUtils.extractImageOrientation(bytes(jpegWithExif(new byte[0]))));
        assertEquals(
                0,
                ImageProcessingUtils.extractImageOrientation(
                        bytes(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xD9})));
        assertEquals(0, ImageProcessingUtils.extractImageOrientation(bytes(new byte[0])));
        assertEquals(
                0,
                ImageProcessingUtils.extractImageOrientation(
                        bytes(new byte[] {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12})));
        assertEquals(
                0,
                ImageProcessingUtils.extractImageOrientation(
                        bytes(
                                new byte[] {
                                    (byte) 0xFF,
                                    (byte) 0xD8,
                                    (byte) 0xFF,
                                    (byte) 0xE1,
                                    0,
                                    10,
                                    'E',
                                    'x'
                                })));
    }

    @Test
    void readsStandaloneTiffInBothByteOrders() throws Exception {
        assertEquals(90, ImageProcessingUtils.extractImageOrientation(bytes(tiff(6, true))));
        assertEquals(270, ImageProcessingUtils.extractImageOrientation(bytes(tiff(8, false))));
    }

    @Test
    void readsPngExifChunk() throws Exception {
        byte[] png =
                concat(
                        pngSignature(),
                        pngChunk("eXIf", tiff(3, false)),
                        pngChunk("IEND", new byte[0]));
        assertEquals(180, ImageProcessingUtils.extractImageOrientation(bytes(png)));
    }

    @Test
    void readsWebpExifChunk() throws Exception {
        byte[] rawTiff = webpWithExif(tiff(6, false));
        assertEquals(90, ImageProcessingUtils.extractImageOrientation(bytes(rawTiff)));

        byte[] withPreamble = webpWithExif(concat(exifPayload(new byte[0]), tiff(8, true)));
        assertEquals(270, ImageProcessingUtils.extractImageOrientation(bytes(withPreamble)));
    }

    @Test
    void readsOrientationFromExifSubIfd() throws Exception {
        byte[] tiff = tiffWithSubIfdOrientation(6);
        assertEquals(90, ImageProcessingUtils.extractImageOrientation(bytes(jpegWithExif(tiff))));
    }

    @Test
    void readerDoesNotRequireMarkSupportingStream() throws Exception {
        byte[] jpeg = jpegWithExif(tiff(6, false));
        OptionalInt result =
                ExifOrientationReader.readOrientationTag(
                        new java.io.FilterInputStream(bytes(jpeg)) {
                            @Override
                            public boolean markSupported() {
                                return false;
                            }
                        });
        assertEquals(OptionalInt.of(6), result);
    }

    private static byte[] exifPayload(byte[] tiff) {
        return concat("Exif\0\0".getBytes(StandardCharsets.ISO_8859_1), tiff);
    }

    private static byte[] jpegSoi() {
        return new byte[] {(byte) 0xFF, (byte) 0xD8};
    }

    private static byte[] jpegWithExif(byte[] tiff) {
        return concat(
                jpegSoi(),
                jpegSegment(0xE1, exifPayload(tiff)),
                new byte[] {(byte) 0xFF, (byte) 0xD9});
    }

    private static byte[] jpegSegment(int marker, byte[] payload) {
        int length = payload.length + 2;
        byte[] out = new byte[4 + payload.length];
        out[0] = (byte) 0xFF;
        out[1] = (byte) marker;
        out[2] = (byte) (length >> 8);
        out[3] = (byte) length;
        System.arraycopy(payload, 0, out, 4, payload.length);
        return out;
    }

    private static byte[] pngSignature() {
        return new byte[] {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
    }

    private static byte[] pngChunk(String type, byte[] data) {
        byte[] out = new byte[8 + data.length + 4];
        writeU32(out, 0, data.length, true);
        System.arraycopy(type.getBytes(StandardCharsets.US_ASCII), 0, out, 4, 4);
        System.arraycopy(data, 0, out, 8, data.length);
        return out;
    }

    private static byte[] webpWithExif(byte[] payload) {
        int padded = payload.length + (payload.length & 1);
        byte[] out = new byte[12 + 8 + padded];
        System.arraycopy("RIFF".getBytes(StandardCharsets.US_ASCII), 0, out, 0, 4);
        writeU32(out, 4, 4 + 8 + padded, false);
        System.arraycopy("WEBP".getBytes(StandardCharsets.US_ASCII), 0, out, 8, 4);
        System.arraycopy("EXIF".getBytes(StandardCharsets.US_ASCII), 0, out, 12, 4);
        writeU32(out, 16, payload.length, false);
        System.arraycopy(payload, 0, out, 20, payload.length);
        return out;
    }

    private static byte[] tiff(int orientation, boolean bigEndian) {
        byte[] out = new byte[26];
        if (bigEndian) {
            out[0] = 'M';
            out[1] = 'M';
            writeU16(out, 2, 42, true);
            writeU32(out, 4, 8, true);
            writeU16(out, 8, 1, true);
            writeU16(out, 10, 0x0112, true);
            writeU16(out, 12, 3, true);
            writeU32(out, 14, 1, true);
            writeU16(out, 18, orientation, true);
        } else {
            out[0] = 'I';
            out[1] = 'I';
            writeU16(out, 2, 42, false);
            writeU32(out, 4, 8, false);
            writeU16(out, 8, 1, false);
            writeU16(out, 10, 0x0112, false);
            writeU16(out, 12, 3, false);
            writeU32(out, 14, 1, false);
            writeU16(out, 18, orientation, false);
        }
        return out;
    }

    private static byte[] tiffWithSubIfdOrientation(int orientation) {
        byte[] out = new byte[44];
        out[0] = 'I';
        out[1] = 'I';
        writeU16(out, 2, 42, false);
        writeU32(out, 4, 8, false);
        // IFD0: one entry, ExifIFDPointer -> offset 26.
        writeU16(out, 8, 1, false);
        writeU16(out, 10, 0x8769, false);
        writeU16(out, 12, 4, false);
        writeU32(out, 14, 1, false);
        writeU32(out, 18, 26, false);
        // Exif SubIFD at offset 26: orientation tag.
        writeU16(out, 26, 1, false);
        writeU16(out, 28, 0x0112, false);
        writeU16(out, 30, 3, false);
        writeU32(out, 32, 1, false);
        writeU16(out, 36, orientation, false);
        return out;
    }

    private static void writeU16(byte[] out, int pos, int value, boolean bigEndian) {
        if (bigEndian) {
            out[pos] = (byte) (value >> 8);
            out[pos + 1] = (byte) value;
        } else {
            out[pos] = (byte) value;
            out[pos + 1] = (byte) (value >> 8);
        }
    }

    private static void writeU32(byte[] out, int pos, long value, boolean bigEndian) {
        if (bigEndian) {
            out[pos] = (byte) (value >> 24);
            out[pos + 1] = (byte) (value >> 16);
            out[pos + 2] = (byte) (value >> 8);
            out[pos + 3] = (byte) value;
        } else {
            out[pos] = (byte) value;
            out[pos + 1] = (byte) (value >> 8);
            out[pos + 2] = (byte) (value >> 16);
            out[pos + 3] = (byte) (value >> 24);
        }
    }

    private static byte[] concat(byte[]... parts) {
        int length = 0;
        for (byte[] part : parts) {
            length += part.length;
        }
        byte[] out = new byte[length];
        int offset = 0;
        for (byte[] part : parts) {
            System.arraycopy(part, 0, out, offset, part.length);
            offset += part.length;
        }
        return out;
    }

    private static ByteArrayInputStream bytes(byte[] data) {
        return new ByteArrayInputStream(data);
    }
}
