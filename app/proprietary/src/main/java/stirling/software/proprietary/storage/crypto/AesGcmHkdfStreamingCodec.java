package stirling.software.proprietary.storage.crypto;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Objects;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Suite-1 payload cipher: AES-256-GCM-HKDF streaming exactly as Tink 1.23's {@code
 * AesGcmHkdfStreaming} implemented it (HKDF-HMAC-SHA256 with the AAD as {@code info}, 40-byte
 * header of length||salt||nonce-prefix, per-segment nonces of prefix||counter||last-flag). This is
 * a byte-compatible port of that published format using only JDK primitives — not a new
 * construction — pinned by cross-implementation fixtures in {@code AesGcmHkdfStreamingCodecTest}
 * generated with the real Tink implementation.
 */
final class AesGcmHkdfStreamingCodec {

    private static final int KEY_SIZE = EncryptedFileFormat.DEK_LENGTH_BYTES;
    private static final int TAG_BYTES = 16;
    private static final int STREAM_HEADER_LENGTH = 1 + KEY_SIZE + 7;
    private static final SecureRandom RANDOM = new SecureRandom();

    private AesGcmHkdfStreamingCodec() {}

    static OutputStream newEncryptingStream(OutputStream out, byte[] dek, byte[] aad)
            throws IOException, GeneralSecurityException {
        return newEncryptingStream(out, dek, aad, EncryptedFileFormat.SEGMENT_SIZE_BYTES);
    }

    static OutputStream newEncryptingStream(
            OutputStream out, byte[] dek, byte[] aad, int segmentSize)
            throws IOException, GeneralSecurityException {
        return new EncryptingStream(out, dek, aad, segmentSize);
    }

    static InputStream newDecryptingStream(InputStream in, byte[] dek, byte[] aad)
            throws GeneralSecurityException {
        return newDecryptingStream(in, dek, aad, EncryptedFileFormat.SEGMENT_SIZE_BYTES);
    }

    static InputStream newDecryptingStream(InputStream in, byte[] dek, byte[] aad, int segmentSize)
            throws GeneralSecurityException {
        return new DecryptingStream(in, dek, aad, segmentSize);
    }

    /** RFC 5869 HKDF-HMAC-SHA256 (extract with salt, expand with info). */
    static byte[] hkdfSha256(byte[] ikm, byte[] salt, byte[] info, int size)
            throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        byte[] saltKey = (salt == null || salt.length == 0) ? new byte[mac.getMacLength()] : salt;
        mac.init(new SecretKeySpec(saltKey, "HmacSHA256"));
        byte[] prk = mac.doFinal(ikm);
        mac.init(new SecretKeySpec(prk, "HmacSHA256"));
        byte[] out = new byte[size];
        byte[] previous = new byte[0];
        int pos = 0;
        for (int counter = 1; pos < size; counter++) {
            mac.update(previous);
            mac.update(info);
            previous = mac.doFinal(new byte[] {(byte) counter});
            int n = Math.min(previous.length, size - pos);
            System.arraycopy(previous, 0, out, pos, n);
            pos += n;
        }
        return out;
    }

    private static SecretKeySpec deriveKey(byte[] ikm, byte[] salt, byte[] aad)
            throws GeneralSecurityException {
        return new SecretKeySpec(hkdfSha256(ikm, salt, aad, KEY_SIZE), "AES");
    }

    private static GCMParameterSpec segmentParams(byte[] prefix7, long segmentNr, boolean last) {
        byte[] nonce = new byte[12];
        System.arraycopy(prefix7, 0, nonce, 0, 7);
        nonce[7] = (byte) (segmentNr >>> 24);
        nonce[8] = (byte) (segmentNr >>> 16);
        nonce[9] = (byte) (segmentNr >>> 8);
        nonce[10] = (byte) segmentNr;
        nonce[11] = (byte) (last ? 1 : 0);
        return new GCMParameterSpec(TAG_BYTES * 8, nonce);
    }

    private static void checkSegmentSize(int segmentSize) {
        if (segmentSize <= STREAM_HEADER_LENGTH + TAG_BYTES) {
            throw new IllegalArgumentException("segment size too small: " + segmentSize);
        }
    }

    private static final class EncryptingStream extends OutputStream {
        private final OutputStream out;
        private final SecretKeySpec key;
        private final byte[] prefix;
        private final byte[] buffer;
        private final int plainSegment;
        private int pos;
        private int capacity;
        private long segmentNr;
        private boolean closed;

        EncryptingStream(OutputStream out, byte[] dek, byte[] aad, int segmentSize)
                throws IOException, GeneralSecurityException {
            checkSegmentSize(segmentSize);
            this.out = out;
            Objects.requireNonNull(aad, "aad");
            byte[] salt = new byte[KEY_SIZE];
            RANDOM.nextBytes(salt);
            this.prefix = new byte[7];
            RANDOM.nextBytes(prefix);
            this.key = deriveKey(dek, salt, aad);
            byte[] header = new byte[STREAM_HEADER_LENGTH];
            header[0] = (byte) STREAM_HEADER_LENGTH;
            System.arraycopy(salt, 0, header, 1, KEY_SIZE);
            System.arraycopy(prefix, 0, header, 1 + KEY_SIZE, 7);
            out.write(header);
            this.plainSegment = segmentSize - TAG_BYTES;
            this.capacity = plainSegment - STREAM_HEADER_LENGTH;
            this.buffer = new byte[plainSegment];
        }

        private void flushSegment(boolean last) throws IOException {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key, segmentParams(prefix, segmentNr++, last));
                out.write(cipher.doFinal(buffer, 0, pos));
            } catch (GeneralSecurityException e) {
                throw new IOException(e);
            }
            pos = 0;
            capacity = plainSegment;
        }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            if (closed) {
                throw new IOException("closed");
            }
            while (len > 0) {
                if (pos == capacity) {
                    // A full buffer with more input behind it is a non-last segment.
                    flushSegment(false);
                }
                int n = Math.min(capacity - pos, len);
                System.arraycopy(b, off, buffer, pos, n);
                pos += n;
                off += n;
                len -= n;
            }
        }

        @Override
        public void write(int b) throws IOException {
            write(new byte[] {(byte) b}, 0, 1);
        }

        @Override
        public void close() throws IOException {
            if (closed) {
                return;
            }
            flushSegment(true);
            closed = true;
            out.close();
        }
    }

    private static final class DecryptingStream extends InputStream {
        private final InputStream in;
        private final byte[] dek;
        private final byte[] aad;
        private final int segmentSize;
        private SecretKeySpec key;
        private byte[] prefix;
        private boolean headerRead;
        private boolean eofCipher;
        private boolean endPlain;
        private boolean error;
        private boolean lastLoaded;
        private long segmentNr;
        private byte[] plain = new byte[0];
        private int plainPos;
        private int carry = -1;
        private final byte[] cipherBuffer;

        DecryptingStream(InputStream in, byte[] dek, byte[] aad, int segmentSize) {
            checkSegmentSize(segmentSize);
            this.in = in;
            this.dek = dek.clone();
            this.aad = Objects.requireNonNull(aad).clone();
            this.segmentSize = segmentSize;
            this.cipherBuffer = new byte[segmentSize + 1];
        }

        private void readHeader() throws IOException {
            byte[] header = new byte[STREAM_HEADER_LENGTH];
            int off = 0;
            while (off < STREAM_HEADER_LENGTH) {
                int read = in.read(header, off, STREAM_HEADER_LENGTH - off);
                if (read < 0) {
                    throw new IOException("Ciphertext is too short");
                }
                if (read == 0) {
                    throw new IOException("Could not read bytes from the ciphertext stream");
                }
                off += read;
            }
            if (header[0] != (byte) STREAM_HEADER_LENGTH) {
                throw new IOException("Invalid ciphertext");
            }
            byte[] salt = Arrays.copyOfRange(header, 1, 1 + KEY_SIZE);
            prefix = Arrays.copyOfRange(header, 1 + KEY_SIZE, STREAM_HEADER_LENGTH);
            try {
                key = deriveKey(dek, salt, aad);
            } catch (GeneralSecurityException e) {
                throw new IOException(e);
            }
            headerRead = true;
        }

        private void loadSegment() throws IOException {
            int cap = segmentNr == 0 ? segmentSize - STREAM_HEADER_LENGTH : segmentSize;
            int filled = 0;
            if (carry >= 0) {
                cipherBuffer[0] = (byte) carry;
                filled = 1;
                carry = -1;
            }
            while (!eofCipher && filled < cap + 1) {
                int read = in.read(cipherBuffer, filled, cap + 1 - filled);
                if (read > 0) {
                    filled += read;
                } else if (read == -1) {
                    eofCipher = true;
                } else {
                    throw new IOException("Could not read bytes from the ciphertext stream");
                }
            }
            boolean last;
            int segmentLength;
            if (!eofCipher) {
                last = false;
                segmentLength = cap;
                carry = cipherBuffer[cap] & 0xff;
            } else {
                last = true;
                segmentLength = filled;
            }
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, segmentParams(prefix, segmentNr, last));
                plain = cipher.doFinal(cipherBuffer, 0, segmentLength);
            } catch (GeneralSecurityException e) {
                error = true;
                plain = new byte[0];
                plainPos = 0;
                throw new IOException(
                        "segmentNr:" + segmentNr + " endOfCiphertext:" + eofCipher, e);
            }
            segmentNr++;
            plainPos = 0;
            if (last) {
                lastLoaded = true;
            }
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            int read = read(one, 0, 1);
            return read == 1 ? one[0] & 0xff : read;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (len == 0) {
                return 0;
            }
            if (error) {
                throw new IOException("Decryption failed.");
            }
            if (!headerRead) {
                readHeader();
            }
            if (endPlain) {
                return -1;
            }
            int read = 0;
            while (read < len) {
                if (plainPos >= plain.length) {
                    if (lastLoaded) {
                        endPlain = true;
                        break;
                    }
                    loadSegment();
                    if (plain.length == 0 && lastLoaded) {
                        endPlain = true;
                        break;
                    }
                }
                int n = Math.min(plain.length - plainPos, len - read);
                System.arraycopy(plain, plainPos, b, off + read, n);
                plainPos += n;
                read += n;
            }
            if (read == 0 && endPlain) {
                return -1;
            }
            return read;
        }

        @Override
        public void close() throws IOException {
            in.close();
        }
    }
}
