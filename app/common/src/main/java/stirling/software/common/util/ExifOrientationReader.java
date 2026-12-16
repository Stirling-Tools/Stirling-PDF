package stirling.software.common.util;

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.PushbackInputStream;
import java.util.OptionalInt;

/**
 * Reads the EXIF orientation tag (0x0112) from JPEG, TIFF, PNG and WebP streams without decoding
 * image pixels. Returns an empty result when the stream has no EXIF orientation tag or cannot be
 * parsed as one of those containers.
 */
final class ExifOrientationReader {

    private static final int TAG_ORIENTATION = 0x0112;
    private static final int TAG_EXIF_IFD_POINTER = 0x8769;
    private static final int TYPE_SHORT = 3;
    private static final int TYPE_LONG = 4;
    private static final int TYPE_IFD = 13;
    private static final int MAX_IFD_ENTRIES = 4096;
    // A JPEG APP1 segment is at most 64KB; larger PNG/WebP chunks are not trusted as EXIF.
    private static final int MAX_EMBEDDED_TIFF_BYTES = 1 << 20;
    private static final int MAX_IFD_BYTES = 128 * 1024;

    private ExifOrientationReader() {}

    static OptionalInt readOrientationTag(InputStream in) throws IOException {
        PushbackInputStream stream = new PushbackInputStream(in, 12);
        byte[] header = stream.readNBytes(12);
        if (header.length == 0) {
            return OptionalInt.empty();
        }
        stream.unread(header);
        try {
            if (header.length >= 2 && isJpeg(header)) {
                return readJpeg(stream);
            }
            if (header.length >= 4 && isTiff(header)) {
                return readTiff(stream);
            }
            if (header.length >= 8 && isPng(header)) {
                return readPng(stream);
            }
            if (header.length >= 12 && isWebp(header)) {
                return readWebp(stream);
            }
            return OptionalInt.empty();
        } catch (EOFException e) {
            return OptionalInt.empty();
        }
    }

    private static boolean isJpeg(byte[] h) {
        return (h[0] & 0xFF) == 0xFF && (h[1] & 0xFF) == 0xD8;
    }

    private static boolean isTiff(byte[] h) {
        return (h[0] == 'I' && h[1] == 'I' && h[2] == 42 && h[3] == 0)
                || (h[0] == 'M' && h[1] == 'M' && h[2] == 0 && h[3] == 42);
    }

    private static boolean isPng(byte[] h) {
        byte[] signature = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
        for (int i = 0; i < signature.length; i++) {
            if (h[i] != signature[i]) {
                return false;
            }
        }
        return true;
    }

    private static boolean isWebp(byte[] h) {
        return h[0] == 'R'
                && h[1] == 'I'
                && h[2] == 'F'
                && h[3] == 'F'
                && h[8] == 'W'
                && h[9] == 'E'
                && h[10] == 'B'
                && h[11] == 'P';
    }

    private static OptionalInt readJpeg(InputStream in) throws IOException {
        if (in.read() != 0xFF || in.read() != 0xD8) {
            return OptionalInt.empty();
        }
        while (true) {
            int prefix = in.read();
            if (prefix == -1) {
                return OptionalInt.empty();
            }
            if (prefix != 0xFF) {
                continue;
            }
            int marker = in.read();
            while (marker == 0xFF) {
                marker = in.read();
            }
            if (marker == -1 || marker == 0xD9 || marker == 0xDA) {
                return OptionalInt.empty();
            }
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
                continue;
            }
            if (marker == 0xD8) {
                return OptionalInt.empty();
            }
            int length = readU16(in.readNBytes(2), 0, true);
            if (length < 2) {
                return OptionalInt.empty();
            }
            int payloadLength = length - 2;
            if (marker == 0xE1 && payloadLength <= MAX_EMBEDDED_TIFF_BYTES) {
                byte[] payload = in.readNBytes(payloadLength);
                if (payload.length < payloadLength) {
                    return OptionalInt.empty();
                }
                if (startsWithExifPreamble(payload)) {
                    OptionalInt orientation = readTiffBytes(payload, 6, payload.length, true);
                    if (orientation.isPresent()) {
                        return orientation;
                    }
                }
            } else {
                in.skipNBytes(payloadLength);
            }
        }
    }

    private static OptionalInt readPng(InputStream in) throws IOException {
        if (in.readNBytes(8).length < 8) {
            return OptionalInt.empty();
        }
        while (true) {
            byte[] chunkHeader = in.readNBytes(8);
            if (chunkHeader.length < 8) {
                return OptionalInt.empty();
            }
            long length = readU32(chunkHeader, 0, true);
            String type =
                    new String(chunkHeader, 4, 4, java.nio.charset.StandardCharsets.ISO_8859_1);
            if ("eXIf".equals(type) && length <= MAX_EMBEDDED_TIFF_BYTES) {
                byte[] payload = in.readNBytes((int) length);
                if (payload.length < length) {
                    return OptionalInt.empty();
                }
                OptionalInt orientation = readTiffBytes(payload, 0, payload.length, true);
                if (orientation.isPresent()) {
                    return orientation;
                }
            } else if (length > 0) {
                in.skipNBytes(length);
            }
            if ("IEND".equals(type)) {
                return OptionalInt.empty();
            }
            in.skipNBytes(4); // CRC
        }
    }

    private static OptionalInt readWebp(InputStream in) throws IOException {
        if (in.readNBytes(12).length < 12) {
            return OptionalInt.empty();
        }
        while (true) {
            byte[] chunkHeader = in.readNBytes(8);
            if (chunkHeader.length < 8) {
                return OptionalInt.empty();
            }
            String fourCc =
                    new String(chunkHeader, 0, 4, java.nio.charset.StandardCharsets.ISO_8859_1);
            long length = readU32(chunkHeader, 4, false);
            if ("EXIF".equals(fourCc) && length <= MAX_EMBEDDED_TIFF_BYTES) {
                byte[] payload = in.readNBytes((int) length);
                if (payload.length < length) {
                    return OptionalInt.empty();
                }
                int start = startsWithExifPreamble(payload) ? 6 : 0;
                OptionalInt orientation = readTiffBytes(payload, start, payload.length, true);
                if (orientation.isPresent()) {
                    return orientation;
                }
            } else if (length > 0) {
                in.skipNBytes(length);
            }
            if ((length & 1) == 1) {
                in.skipNBytes(1);
            }
        }
    }

    private static boolean startsWithExifPreamble(byte[] payload) {
        return payload.length >= 6
                && payload[0] == 'E'
                && payload[1] == 'x'
                && payload[2] == 'i'
                && payload[3] == 'f'
                && payload[4] == 0
                && payload[5] == 0;
    }

    private static OptionalInt readTiff(InputStream in) throws IOException {
        byte[] header = in.readNBytes(8);
        if (header.length < 8) {
            return OptionalInt.empty();
        }
        boolean bigEndian = header[0] == 'M';
        if (!isTiff(header)) {
            return OptionalInt.empty();
        }
        long ifdOffset = readU32(header, 4, bigEndian);
        if (ifdOffset < 8) {
            return OptionalInt.empty();
        }
        in.skipNBytes(ifdOffset - 8);
        byte[] countBytes = in.readNBytes(2);
        if (countBytes.length < 2) {
            return OptionalInt.empty();
        }
        int count = readU16(countBytes, 0, bigEndian);
        int arrayLength = count * 12;
        if (count == 0 || count > MAX_IFD_ENTRIES || arrayLength > MAX_IFD_BYTES) {
            return OptionalInt.empty();
        }
        byte[] entries = in.readNBytes(arrayLength);
        if (entries.length < arrayLength) {
            return OptionalInt.empty();
        }
        // Standalone TIFFs keep orientation in IFD0, so inline values are enough here.
        IfdInfo info = parseIfdEntries(entries, 0, count, 0, entries.length, bigEndian);
        return info.orientation() >= 0 ? OptionalInt.of(info.orientation()) : OptionalInt.empty();
    }

    private static OptionalInt readTiffBytes(
            byte[] data, int offset, int limit, boolean checkExifSubIfd) {
        if (offset < 0 || limit > data.length || limit - offset < 8) {
            return OptionalInt.empty();
        }
        boolean bigEndian;
        if (data[offset] == 'I' && data[offset + 1] == 'I') {
            bigEndian = false;
        } else if (data[offset] == 'M' && data[offset + 1] == 'M') {
            bigEndian = true;
        } else {
            return OptionalInt.empty();
        }
        if (readU16(data, offset + 2, bigEndian) != 42) {
            return OptionalInt.empty();
        }
        long ifd0Offset = readU32(data, offset + 4, bigEndian);
        IfdInfo ifd0 = readIfd(data, offset, limit, ifd0Offset, bigEndian);
        if (ifd0.orientation() >= 0) {
            return OptionalInt.of(ifd0.orientation());
        }
        if (checkExifSubIfd && ifd0.exifSubIfdOffset() > 0) {
            IfdInfo subIfd = readIfd(data, offset, limit, ifd0.exifSubIfdOffset(), bigEndian);
            if (subIfd.orientation() >= 0) {
                return OptionalInt.of(subIfd.orientation());
            }
        }
        return OptionalInt.empty();
    }

    private static IfdInfo readIfd(
            byte[] data, int base, int limit, long ifdOffset, boolean bigEndian) {
        if (ifdOffset < 0 || ifdOffset > limit - base - 2) {
            return IfdInfo.EMPTY;
        }
        int pos = base + (int) ifdOffset;
        int count = readU16(data, pos, bigEndian);
        if (count == 0 || count > MAX_IFD_ENTRIES) {
            return IfdInfo.EMPTY;
        }
        long end = (long) pos + 2 + (long) count * 12;
        if (end > limit) {
            return IfdInfo.EMPTY;
        }
        return parseIfdEntries(data, pos + 2, count, base, limit, bigEndian);
    }

    private static IfdInfo parseIfdEntries(
            byte[] data, int entriesStart, int count, int base, int limit, boolean bigEndian) {
        int orientation = -1;
        long exifSubIfdOffset = -1;
        for (int i = 0; i < count; i++) {
            int entry = entriesStart + i * 12;
            int tag = readU16(data, entry, bigEndian);
            int type = readU16(data, entry + 2, bigEndian);
            long valueCount = readU32(data, entry + 4, bigEndian);
            if (tag == TAG_ORIENTATION && valueCount >= 1) {
                int value =
                        readShortValue(data, entry + 8, type, valueCount, base, limit, bigEndian);
                if (value >= 0) {
                    orientation = value;
                }
            } else if (tag == TAG_EXIF_IFD_POINTER
                    && (type == TYPE_LONG || type == TYPE_IFD)
                    && valueCount >= 1) {
                long value = readU32(data, entry + 8, bigEndian);
                if (value > 0) {
                    exifSubIfdOffset = value;
                }
            }
        }
        return new IfdInfo(orientation, exifSubIfdOffset);
    }

    private static int readShortValue(
            byte[] data,
            int valuePos,
            int type,
            long count,
            int base,
            int limit,
            boolean bigEndian) {
        if (type != TYPE_SHORT) {
            return -1;
        }
        if (count == 1) {
            return readU16(data, valuePos, bigEndian);
        }
        long valueOffset = readU32(data, valuePos, bigEndian);
        long absolute = (long) base + valueOffset;
        if (absolute < base || absolute + 2 > limit) {
            return -1;
        }
        return readU16(data, (int) absolute, bigEndian);
    }

    private static int readU16(byte[] data, int pos, boolean bigEndian) {
        if (pos < 0 || pos + 2 > data.length) {
            return 0;
        }
        int b0 = data[pos] & 0xFF;
        int b1 = data[pos + 1] & 0xFF;
        return bigEndian ? (b0 << 8) | b1 : (b1 << 8) | b0;
    }

    private static long readU32(byte[] data, int pos, boolean bigEndian) {
        if (pos < 0 || pos + 4 > data.length) {
            return 0;
        }
        long b0 = data[pos] & 0xFF;
        long b1 = data[pos + 1] & 0xFF;
        long b2 = data[pos + 2] & 0xFF;
        long b3 = data[pos + 3] & 0xFF;
        return bigEndian
                ? (b0 << 24) | (b1 << 16) | (b2 << 8) | b3
                : (b3 << 24) | (b2 << 16) | (b1 << 8) | b0;
    }

    private record IfdInfo(int orientation, long exifSubIfdOffset) {
        static final IfdInfo EMPTY = new IfdInfo(-1, -1);
    }
}
