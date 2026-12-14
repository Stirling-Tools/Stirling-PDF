package stirling.software.common.util;

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.PushbackInputStream;
import java.util.Arrays;

/**
 * JDK-only EXIF orientation reader: TIFF IFD0 tag 0x0112 from JPEG APP1, PNG eXIf, WebP EXIF and
 * raw TIFF payloads. Container segments are walked streaming; only the EXIF payload is buffered.
 * Malformed or truncated content yields null, never an exception; genuine stream {@link
 * IOException}s propagate.
 */
final class ExifOrientation {

    private static final int TAG_ORIENTATION = 0x0112;
    private static final int MAX_EXIF_PAYLOAD = 16 * 1024 * 1024;

    private ExifOrientation() {}

    /** Raw orientation tag value, or null when absent or unparseable. */
    static Integer orientationTag(InputStream in) throws IOException {
        try {
            return readOrientationTag(in);
        } catch (EOFException e) {
            return null;
        }
    }

    private static Integer readOrientationTag(InputStream in) throws IOException {
        byte[] head = in.readNBytes(8);
        if (head.length == 0) {
            return null;
        }
        if (head.length >= 2 && (head[0] & 0xFF) == 0xFF && (head[1] & 0xFF) == 0xD8) {
            return fromJpeg(in, head);
        }
        if (head.length == 8
                && Arrays.equals(
                        head, new byte[] {(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})) {
            return fromPng(in);
        }
        if (head.length == 8 && ascii(head, 0, "RIFF")) {
            byte[] webp = in.readNBytes(4);
            if (webp.length == 4 && ascii(webp, 0, "WEBP")) {
                return fromWebp(in);
            }
            return null;
        }
        if (isTiffHeader(head, 0)) {
            return fromTiffStream(in, head);
        }
        return null;
    }

    private static Integer fromJpeg(InputStream in, byte[] head) throws IOException {
        // head holds SOI plus the first bytes of the next segment; push them back so the
        // marker walk below is plain sequential reading.
        PushbackInputStream pb = new PushbackInputStream(in, 8);
        pb.unread(head, 2, head.length - 2);
        while (true) {
            int b0 = pb.read();
            if (b0 < 0 || b0 != 0xFF) return null;
            int marker;
            do {
                marker = pb.read();
                if (marker < 0) return null;
            } while (marker == 0xFF); // fill bytes
            if (marker == 0xD9 || marker == 0xDA) return null; // EOI / SOS
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue; // lengthless
            byte[] lenBytes = pb.readNBytes(2);
            if (lenBytes.length < 2) return null;
            int segLen = u16be(lenBytes, 0);
            if (segLen < 2) return null;
            byte[] payload = pb.readNBytes(segLen - 2);
            if (payload.length < segLen - 2) return null;
            if (marker == 0xE1 && payload.length >= 6 && ascii(payload, 0, "Exif\u0000\u0000")) {
                return orientationTagOfPayload(payload, 0, payload.length);
            }
        }
    }

    private static Integer fromPng(InputStream in) throws IOException {
        while (true) {
            byte[] type = in.readNBytes(8);
            if (type.length < 8) return null;
            long chunkLen = u32be(type, 0);
            if (ascii(type, 4, "eXIf")) {
                if (chunkLen > MAX_EXIF_PAYLOAD) return null;
                byte[] payload = in.readNBytes((int) chunkLen);
                if (payload.length < chunkLen) return null;
                return orientationTagOfPayload(payload, 0, payload.length);
            }
            if (ascii(type, 4, "IEND")) return null;
            if (!skipFully(in, chunkLen + 4)) return null; // payload + CRC
        }
    }

    private static Integer fromWebp(InputStream in) throws IOException {
        while (true) {
            byte[] hdr = in.readNBytes(8);
            if (hdr.length < 8) return null;
            long chunkSize = u32le(hdr, 4);
            if (ascii(hdr, 0, "EXIF")) {
                if (chunkSize > MAX_EXIF_PAYLOAD) return null;
                byte[] payload = in.readNBytes((int) chunkSize);
                if (payload.length < chunkSize) return null;
                return orientationTagOfPayload(payload, 0, payload.length);
            }
            if (!skipFully(in, chunkSize + (chunkSize & 1))) return null; // payload + pad byte
        }
    }

    /**
     * Raw TIFF: walk the stream to IFD0; orientation values behind the read position fail closed.
     */
    private static Integer fromTiffStream(InputStream in, byte[] head) throws IOException {
        boolean le = head[0] == 'I';
        if (u16(head, 2, le) != 42) return null;
        long ifdOff = u32(head, 4, le);
        if (ifdOff < 8) return null;
        if (!skipFully(in, ifdOff - 8)) return null;
        byte[] countBytes = in.readNBytes(2);
        if (countBytes.length < 2) return null;
        int count = u16(countBytes, 0, le);
        long pos = ifdOff + 2; // stream position relative to TIFF base
        for (int i = 0; i < count; i++) {
            byte[] entry = in.readNBytes(12);
            if (entry.length < 12) return null;
            pos += 12;
            if (u16(entry, 0, le) != TAG_ORIENTATION) continue;
            int type = u16(entry, 2, le);
            long n = u32(entry, 4, le);
            int typeSize = tiffTypeSize(type);
            if (typeSize == 0 || n < 1) return null;
            if ((long) typeSize * n <= 4) {
                Long v = scalarValue(entry, 8, type, le);
                return v == null ? null : v.intValue();
            }
            long target = u32(entry, 8, le);
            if (target < pos || !skipFully(in, target - pos)) return null;
            byte[] value = in.readNBytes(typeSize);
            if (value.length < typeSize) return null;
            Long v = scalarValue(value, 0, type, le);
            return v == null ? null : v.intValue();
        }
        return null;
    }

    private static Integer orientationTagOfPayload(byte[] payload, int start, int end) {
        if (end - start >= 6 && ascii(payload, start, "Exif\u0000\u0000")) {
            start += 6;
        }
        Long tag = parseIfd0Orientation(payload, start, end);
        return tag == null ? null : tag.intValue();
    }

    private static Long parseIfd0Orientation(byte[] d, int base, int end) {
        if (end - base < 8 || !isTiffHeader(d, base)) return null;
        boolean le = d[base] == 'I';
        if (u16(d, base + 2, le) != 42) return null;
        long ifdOffL = u32(d, base + 4, le);
        if (ifdOffL < 0 || ifdOffL > (long) end - base - 2) return null;
        int ifd = base + (int) ifdOffL;
        int count = u16(d, ifd, le);
        int entry = ifd + 2;
        for (int i = 0; i < count; i++) {
            if (entry + 12 > end) return null;
            if (u16(d, entry, le) == TAG_ORIENTATION) {
                int type = u16(d, entry + 2, le);
                long n = u32(d, entry + 4, le);
                int typeSize = tiffTypeSize(type);
                if (typeSize == 0 || n < 1) return null;
                int pos;
                if ((long) typeSize * n <= 4) {
                    pos = entry + 8;
                } else {
                    long off = u32(d, entry + 8, le);
                    if (off < 0 || off > (long) end - base - (long) typeSize * n) return null;
                    pos = base + (int) off;
                }
                if (pos + typeSize > end) return null;
                return scalarValue(d, pos, type, le);
            }
            entry += 12;
        }
        return null;
    }

    private static int tiffTypeSize(int type) {
        return switch (type) {
            case 1, 2, 6, 7 -> 1;
            case 3, 8 -> 2;
            case 4, 9, 11 -> 4;
            case 5, 10, 12 -> 8;
            default -> 0;
        };
    }

    private static Long scalarValue(byte[] d, int pos, int type, boolean le) {
        return switch (type) {
            case 1 -> (long) (d[pos] & 0xFF);
            case 3 -> (long) u16(d, pos, le);
            case 4 -> u32(d, pos, le);
            case 6 -> (long) d[pos];
            case 8 -> (long) (short) u16(d, pos, le);
            case 9 -> (long) (int) u32(d, pos, le);
            default -> null;
        };
    }

    private static boolean skipFully(InputStream in, long n) throws IOException {
        long remaining = n;
        while (remaining > 0) {
            long skipped = in.skip(remaining);
            if (skipped <= 0) {
                if (in.read() < 0) return false;
                skipped = 1;
            }
            remaining -= skipped;
        }
        return true;
    }

    private static boolean isTiffHeader(byte[] d, int off) {
        return off + 4 <= d.length
                && ((d[off] == 'I' && d[off + 1] == 'I') || (d[off] == 'M' && d[off + 1] == 'M'));
    }

    private static boolean ascii(byte[] d, int off, String s) {
        if (off < 0 || off + s.length() > d.length) return false;
        for (int i = 0; i < s.length(); i++) {
            if (d[off + i] != (byte) s.charAt(i)) return false;
        }
        return true;
    }

    private static int u16be(byte[] d, int off) {
        return ((d[off] & 0xFF) << 8) | (d[off + 1] & 0xFF);
    }

    private static int u16(byte[] d, int off, boolean le) {
        return le ? (d[off] & 0xFF) | ((d[off + 1] & 0xFF) << 8) : u16be(d, off);
    }

    private static long u32be(byte[] d, int off) {
        return ((long) (d[off] & 0xFF) << 24)
                | ((long) (d[off + 1] & 0xFF) << 16)
                | ((long) (d[off + 2] & 0xFF) << 8)
                | (d[off + 3] & 0xFF);
    }

    private static long u32le(byte[] d, int off) {
        return (d[off] & 0xFF)
                | ((long) (d[off + 1] & 0xFF) << 8)
                | ((long) (d[off + 2] & 0xFF) << 16)
                | ((long) (d[off + 3] & 0xFF) << 24);
    }

    private static long u32(byte[] d, int off, boolean le) {
        return le ? u32le(d, off) : u32be(d, off);
    }
}
