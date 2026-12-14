package stirling.software.proprietary.storage.crypto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.UUID;

import org.junit.jupiter.api.Test;

/**
 * Pins suite 1 to Tink 1.23's wire format: the {@code .bin} fixtures were produced by the real
 * {@code AesGcmHkdfStreaming} (DEK {@code 00..1f}, fixed header) before the dependency was removed,
 * so decrypting them proves backing-file compatibility in both directions.
 */
class AesGcmHkdfStreamingCodecTest {

    private static final byte[] DEK = new byte[32];
    private static final UUID KEY_ID = UUID.fromString("123e4567-e89b-12d3-a456-426614174000");
    private static final int SMALL_SEGMENT = 128;

    static {
        for (int i = 0; i < DEK.length; i++) {
            DEK[i] = (byte) i;
        }
    }

    private static byte[] aadFor(long plaintextLength) {
        byte[] wrapped = new byte[EncryptedFileFormat.WRAPPED_DEK_LENGTH];
        for (int i = 0; i < wrapped.length; i++) {
            wrapped[i] = (byte) (0xA0 + i);
        }
        return new EncryptedFileFormat.Header(
                        EncryptedFileFormat.FORMAT_VERSION,
                        EncryptedFileFormat.SUITE_AES_GCM_HKDF_1MIB,
                        KEY_ID,
                        plaintextLength,
                        wrapped)
                .associatedData();
    }

    private static byte[] pattern(int length) {
        byte[] bytes = new byte[length];
        for (int i = 0; i < length; i++) {
            bytes[i] = (byte) (i * 31);
        }
        return bytes;
    }

    private static byte[] fixture(String name) throws IOException {
        try (InputStream in =
                AesGcmHkdfStreamingCodecTest.class.getResourceAsStream(
                        "/crypto/aes-gcm-hkdf/" + name)) {
            return in.readAllBytes();
        }
    }

    private static byte[] decrypt(byte[] ciphertext, byte[] aad, int segmentSize) throws Exception {
        try (InputStream in =
                AesGcmHkdfStreamingCodec.newDecryptingStream(
                        new ByteArrayInputStream(ciphertext), DEK, aad, segmentSize)) {
            return in.readAllBytes();
        }
    }

    private static byte[] encrypt(byte[] plaintext, byte[] aad, int segmentSize) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (OutputStream enc =
                AesGcmHkdfStreamingCodec.newEncryptingStream(out, DEK, aad, segmentSize)) {
            enc.write(plaintext);
        }
        return out.toByteArray();
    }

    @Test
    void hkdfMatchesRfc5869TestCase1() throws Exception {
        byte[] ikm = new byte[22];
        Arrays.fill(ikm, (byte) 0x0b);
        byte[] salt = new byte[13];
        byte[] info = new byte[10];
        for (int i = 0; i < salt.length; i++) {
            salt[i] = (byte) i;
        }
        for (int i = 0; i < info.length; i++) {
            info[i] = (byte) (0xf0 + i);
        }
        byte[] okm = AesGcmHkdfStreamingCodec.hkdfSha256(ikm, salt, info, 42);
        assertThat(okm)
                .isEqualTo(
                        hexBytes(
                                "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"));
    }

    @Test
    void decryptsProductionSizeTinkFixtures() throws Exception {
        assertThat(
                        decrypt(
                                fixture("tink-empty.bin"),
                                aadFor(0),
                                EncryptedFileFormat.SEGMENT_SIZE_BYTES))
                .isEmpty();
        assertThat(
                        decrypt(
                                fixture("tink-hello.bin"),
                                aadFor(24),
                                EncryptedFileFormat.SEGMENT_SIZE_BYTES))
                .isEqualTo("hello storage encryption".getBytes(StandardCharsets.UTF_8));
        assertThat(
                        decrypt(
                                fixture("tink-pattern4097.bin"),
                                aadFor(4097),
                                EncryptedFileFormat.SEGMENT_SIZE_BYTES))
                .isEqualTo(pattern(4097));
        // 1,048,521 bytes crosses the first-segment boundary (1,048,520) exactly.
        assertThat(
                        decrypt(
                                fixture("tink-boundary.bin"),
                                aadFor(1048521),
                                EncryptedFileFormat.SEGMENT_SIZE_BYTES))
                .isEqualTo(pattern(1048521));
    }

    @Test
    void decryptsSmallSegmentTinkFixture() throws Exception {
        assertThat(decrypt(fixture("tink-smallseg1000.bin"), aadFor(1000), SMALL_SEGMENT))
                .isEqualTo(pattern(1000));
    }

    @Test
    void roundTripsAcrossSegmentBoundaries() throws Exception {
        // segment=128: first plaintext segment holds 72 bytes, later segments 112.
        for (int length : new int[] {0, 1, 71, 72, 73, 183, 184, 185, 1000}) {
            byte[] plaintext = pattern(length);
            byte[] ciphertext = encrypt(plaintext, aadFor(length), SMALL_SEGMENT);
            assertThat(decrypt(ciphertext, aadFor(length), SMALL_SEGMENT))
                    .as("length %d", length)
                    .isEqualTo(plaintext);
        }
    }

    @Test
    void decryptsThroughThrottledReads() throws Exception {
        byte[] ciphertext = fixture("tink-pattern4097.bin");
        InputStream throttled =
                new FilterInputStream(new ByteArrayInputStream(ciphertext)) {
                    @Override
                    public int read(byte[] b, int off, int len) throws IOException {
                        return super.read(b, off, Math.min(len, 7));
                    }
                };
        try (InputStream in =
                AesGcmHkdfStreamingCodec.newDecryptingStream(throttled, DEK, aadFor(4097))) {
            assertThat(in.readAllBytes()).isEqualTo(pattern(4097));
        }
    }

    @Test
    void rejectsTamperedCiphertext() throws Exception {
        byte[] valid = fixture("tink-hello.bin");
        byte[] aad = aadFor(24);
        int segmentSize = EncryptedFileFormat.SEGMENT_SIZE_BYTES;

        assertThatThrownBy(() -> decrypt(Arrays.copyOf(valid, valid.length - 1), aad, segmentSize))
                .isInstanceOf(IOException.class);
        assertThatThrownBy(() -> decrypt(Arrays.copyOf(valid, valid.length + 1), aad, segmentSize))
                .isInstanceOf(IOException.class);

        byte[] flippedTag = valid.clone();
        flippedTag[flippedTag.length - 1] ^= 0x01;
        assertThatThrownBy(() -> decrypt(flippedTag, aad, segmentSize))
                .isInstanceOf(IOException.class);

        byte[] flippedSalt = valid.clone();
        flippedSalt[5] ^= 0x01;
        assertThatThrownBy(() -> decrypt(flippedSalt, aad, segmentSize))
                .isInstanceOf(IOException.class);

        byte[] badHeaderLength = valid.clone();
        badHeaderLength[0] = 39;
        assertThatThrownBy(() -> decrypt(badHeaderLength, aad, segmentSize))
                .isInstanceOf(IOException.class);

        assertThatThrownBy(() -> decrypt(valid, aadFor(25), segmentSize))
                .isInstanceOf(IOException.class);
    }

    private static byte[] hexBytes(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }
}
