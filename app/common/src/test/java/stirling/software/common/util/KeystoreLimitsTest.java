package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.stream.Stream;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.PBEParameterSpec;

import org.bouncycastle.asn1.ASN1Encodable;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.BEROctetString;
import org.bouncycastle.asn1.DERNull;
import org.bouncycastle.asn1.DEROctetString;
import org.bouncycastle.asn1.DERSequence;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.AuthenticatedSafe;
import org.bouncycastle.asn1.pkcs.ContentInfo;
import org.bouncycastle.asn1.pkcs.EncryptedData;
import org.bouncycastle.asn1.pkcs.EncryptedPrivateKeyInfo;
import org.bouncycastle.asn1.pkcs.EncryptionScheme;
import org.bouncycastle.asn1.pkcs.KeyDerivationFunc;
import org.bouncycastle.asn1.pkcs.MacData;
import org.bouncycastle.asn1.pkcs.PBES2Parameters;
import org.bouncycastle.asn1.pkcs.PBKDF2Params;
import org.bouncycastle.asn1.pkcs.PKCS12PBEParams;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.Pfx;
import org.bouncycastle.asn1.pkcs.SafeBag;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.asn1.x509.DigestInfo;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

class KeystoreLimitsTest {

    private static final char[] PASSWORD = "password".toCharArray();
    private static final ASN1ObjectIdentifier SHA1 = PKCSObjectIdentifiers.id_hmacWithSHA1;
    private static final ASN1ObjectIdentifier SHA256 = PKCSObjectIdentifiers.id_hmacWithSHA256;
    private static final ASN1ObjectIdentifier SHA512 = PKCSObjectIdentifiers.id_hmacWithSHA512;

    @ParameterizedTest
    @MethodSource("accepted")
    void accepts(byte[] keystore) throws Exception {
        assertThat(KeystoreLimits.allows(keystore, PASSWORD)).isTrue();
    }

    static Stream<Named<byte[]>> accepted() throws Exception {
        return Stream.of(
                Named.of("Java PKCS12", javaKeystore("PKCS12")),
                Named.of("Java JKS", javaKeystore("JKS")),
                Named.of("OpenSSL defaults", identities(1, 2048, SHA256)),
                Named.of("legacy 3DES", pfx(2048, encrypted(legacy(2048)), keys(legacy(2048)))),
                Named.of(
                        "legacy 600k",
                        pfx(600_000, encrypted(legacy(600_000)), keys(legacy(600_000)))),
                Named.of("one 600k identity", identities(1, 600_000, SHA256)),
                Named.of("fifteen 600k identities", identities(15, 600_000, SHA256)),
                Named.of("1.3M SHA-1", identities(1, 1_300_000, SHA1)),
                Named.of(
                        "many keys",
                        pfx(
                                10_000,
                                encrypted(pbes2(10_000, SHA256)),
                                keys(
                                        Collections.nCopies(100, pbes2(600_000, SHA256))
                                                .toArray(AlgorithmIdentifier[]::new)))),
                Named.of("no integrity check", pfx(null, encrypted(pbes2(2048, SHA256)))),
                Named.of(
                        "key inside an encrypted section",
                        pfx(2048, encryptedKeys(pbes2(2048, SHA256)))));
    }

    @ParameterizedTest
    @MethodSource("refused")
    void refuses(byte[] keystore) throws Exception {
        assertThat(KeystoreLimits.allows(keystore, PASSWORD)).isFalse();
    }

    static Stream<Named<byte[]>> refused() throws Exception {
        return Stream.of(
                Named.of("many sections", identities(17, 600_000, SHA256)),
                Named.of("slow section", pfx(1, encrypted(pbes2(2_500_001, SHA512)))),
                Named.of("integrity check", pfx(10_000_001, keys(pbes2(1, SHA256)))),
                Named.of("zero iterations", pfx(0, keys(pbes2(1, SHA256)))),
                Named.of("slow key", pfx(1, keys(pbes2(1_500_001, SHA1)))),
                Named.of("slow legacy key", pfx(1, keys(legacy(750_001)))),
                Named.of("slow key after a fast one", pfx(1, keys(legacy(1), legacy(5_000_000)))),
                Named.of("slow key inside a section", pfx(1, encryptedKeys(legacy(5_000_000)))),
                Named.of(
                        "unsupported PRF",
                        pfx(1, encrypted(pbes2(1, PKCSObjectIdentifiers.id_hmacWithSHA512_224)))));
    }

    @Test
    void acceptsIndefiniteLengthEncoding() throws Exception {
        assertThat(
                        KeystoreLimits.allows(
                                Pfx.getInstance(identities(2, 2048, SHA256)).getEncoded("BER"),
                                PASSWORD))
                .isTrue();
    }

    @Test
    void leavesAWrongPasswordToTheLoader() throws Exception {
        assertThat(KeystoreLimits.allows(javaKeystore("PKCS12"), "wrong".toCharArray())).isTrue();
    }

    @Test
    void reportsAnUnreadableFile() {
        assertThatThrownBy(() -> KeystoreLimits.allows("not a keystore".getBytes(), PASSWORD))
                .isInstanceOf(IOException.class);
        assertThatThrownBy(() -> KeystoreLimits.allows(new byte[0], PASSWORD))
                .isInstanceOf(IOException.class);
    }

    private static byte[] javaKeystore(String type) throws Exception {
        KeyStore keystore = KeyStore.getInstance(type);
        keystore.load(null, null);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        keystore.store(out, PASSWORD);
        return out.toByteArray();
    }

    private static byte[] identities(int count, int iterations, ASN1ObjectIdentifier prf)
            throws Exception {
        List<ContentInfo> sections = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            sections.add(keys(pbes2(iterations, prf)));
            sections.add(encrypted(pbes2(iterations, prf)));
        }
        return pfx(iterations, sections.toArray(ContentInfo[]::new));
    }

    private static byte[] pfx(Integer macIterations, ContentInfo... sections) throws IOException {
        MacData mac =
                macIterations == null
                        ? null
                        : new MacData(
                                new DigestInfo(
                                        new AlgorithmIdentifier(NISTObjectIdentifiers.id_sha256),
                                        new byte[32]),
                                new byte[8],
                                macIterations);
        return new Pfx(
                        new ContentInfo(
                                PKCSObjectIdentifiers.data,
                                new BEROctetString(new AuthenticatedSafe(sections).getEncoded())),
                        mac)
                .getEncoded();
    }

    private static ContentInfo encrypted(AlgorithmIdentifier algorithm) {
        return encrypted(algorithm, new byte[32]);
    }

    private static ContentInfo encrypted(AlgorithmIdentifier algorithm, byte[] content) {
        return new ContentInfo(
                PKCSObjectIdentifiers.encryptedData,
                new EncryptedData(
                        PKCSObjectIdentifiers.data, algorithm, new DEROctetString(content)));
    }

    private static ContentInfo keys(AlgorithmIdentifier... algorithms) throws IOException {
        return new ContentInfo(PKCSObjectIdentifiers.data, new DEROctetString(keyBags(algorithms)));
    }

    private static ContentInfo encryptedKeys(AlgorithmIdentifier... algorithms)
            throws IOException, GeneralSecurityException {
        SecretKey key =
                SecretKeyFactory.getInstance("PBE").generateSecret(new PBEKeySpec(PASSWORD));
        Cipher cipher = Cipher.getInstance("PBEWithHmacSHA256AndAES_256");
        cipher.init(
                Cipher.ENCRYPT_MODE,
                key,
                new PBEParameterSpec(new byte[8], 1, new IvParameterSpec(new byte[16])));
        return encrypted(pbes2(1, SHA256), cipher.doFinal(keyBags(algorithms)));
    }

    private static byte[] keyBags(AlgorithmIdentifier... algorithms) throws IOException {
        return new DERSequence(
                        Stream.of(algorithms)
                                .map(
                                        algorithm ->
                                                new SafeBag(
                                                        PKCSObjectIdentifiers.pkcs8ShroudedKeyBag,
                                                        new EncryptedPrivateKeyInfo(
                                                                algorithm, new byte[32])))
                                .toArray(ASN1Encodable[]::new))
                .getEncoded();
    }

    private static AlgorithmIdentifier legacy(int iterations) {
        return new AlgorithmIdentifier(
                PKCSObjectIdentifiers.pbeWithSHAAnd3_KeyTripleDES_CBC,
                new PKCS12PBEParams(new byte[8], iterations));
    }

    private static AlgorithmIdentifier pbes2(int iterations, ASN1ObjectIdentifier prf) {
        return new AlgorithmIdentifier(
                PKCSObjectIdentifiers.id_PBES2,
                new PBES2Parameters(
                        new KeyDerivationFunc(
                                PKCSObjectIdentifiers.id_PBKDF2,
                                new PBKDF2Params(
                                        new byte[8],
                                        iterations,
                                        32,
                                        new AlgorithmIdentifier(prf, DERNull.INSTANCE))),
                        new EncryptionScheme(
                                NISTObjectIdentifiers.id_aes256_CBC,
                                new DEROctetString(new byte[16]))));
    }
}
