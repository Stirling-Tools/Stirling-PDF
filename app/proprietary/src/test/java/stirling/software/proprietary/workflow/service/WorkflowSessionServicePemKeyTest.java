package stirling.software.proprietary.workflow.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import java.io.ByteArrayInputStream;
import java.io.StringWriter;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.Security;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.Date;
import java.util.stream.Stream;

import org.bouncycastle.asn1.DERNull;
import org.bouncycastle.asn1.DEROctetString;
import org.bouncycastle.asn1.DERSequence;
import org.bouncycastle.asn1.cryptopro.CryptoProObjectIdentifiers;
import org.bouncycastle.asn1.misc.MiscObjectIdentifiers;
import org.bouncycastle.asn1.misc.ScryptParams;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.EncryptedPrivateKeyInfo;
import org.bouncycastle.asn1.pkcs.EncryptionScheme;
import org.bouncycastle.asn1.pkcs.KeyDerivationFunc;
import org.bouncycastle.asn1.pkcs.PBES2Parameters;
import org.bouncycastle.asn1.pkcs.PBKDF2Params;
import org.bouncycastle.asn1.pkcs.PKCS12PBEParams;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.PrivateKeyInfo;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.crypto.util.ScryptConfig;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.bouncycastle.pkcs.PKCS8EncryptedPrivateKeyInfoBuilder;
import org.bouncycastle.pkcs.jcajce.JcePKCSPBEOutputEncryptorBuilder;
import org.bouncycastle.util.io.pem.PemObject;
import org.bouncycastle.util.io.pem.PemWriter;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.InjectMocks;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

@ExtendWith(MockitoExtension.class)
class WorkflowSessionServicePemKeyTest {

    private static final String PASSWORD = "password";

    @InjectMocks private WorkflowSessionService service;

    private static KeyPair keyPair;
    private static byte[] certPem;

    @BeforeAll
    static void createKeyAndCertificate() throws Exception {
        Security.addProvider(new BouncyCastleProvider());
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        keyPair = generator.generateKeyPair();
        X500Name subject = new X500Name("CN=Signer");
        X509Certificate cert =
                new JcaX509CertificateConverter()
                        .getCertificate(
                                new JcaX509v3CertificateBuilder(
                                                subject,
                                                BigInteger.ONE,
                                                new Date(),
                                                new Date(System.currentTimeMillis() + 86_400_000L),
                                                subject,
                                                keyPair.getPublic())
                                        .build(
                                                new JcaContentSignerBuilder("SHA256withRSA")
                                                        .build(keyPair.getPrivate())));
        certPem = pem("CERTIFICATE", cert.getEncoded());
    }

    @ParameterizedTest
    @MethodSource("acceptedEncryptions")
    void acceptsEncryptedKey(JcePKCSPBEOutputEncryptorBuilder encryption) throws Exception {
        PrivateKeyInfo keyInfo = PrivateKeyInfo.getInstance(keyPair.getPrivate().getEncoded());
        byte[] encryptedKey =
                new PKCS8EncryptedPrivateKeyInfoBuilder(keyInfo)
                        .build(encryption.setProvider("BC").build(PASSWORD.toCharArray()))
                        .getEncoded();

        byte[] keystoreBytes =
                service.buildPkcs12FromPem(
                        file("privateKeyFile", pem("ENCRYPTED PRIVATE KEY", encryptedKey)),
                        file("certFile", certPem),
                        PASSWORD);

        KeyStore keyStore = KeyStore.getInstance("PKCS12");
        keyStore.load(new ByteArrayInputStream(keystoreBytes), PASSWORD.toCharArray());
        assertThat(keyStore.getKey("alias", PASSWORD.toCharArray()).getEncoded())
                .isEqualTo(keyPair.getPrivate().getEncoded());
    }

    static Stream<Named<JcePKCSPBEOutputEncryptorBuilder>> acceptedEncryptions() {
        return Stream.of(
                Named.of("scrypt with OpenSSL defaults", scrypt(16384, 8, 1)),
                Named.of("scrypt at the memory limit", scrypt(32768, 8, 1)),
                Named.of("scrypt at the cost limit", scrypt(16384, 8, 8)),
                Named.of("scrypt at the buffer limit", scrypt(32, 1, 32768)),
                Named.of(
                        "PBKDF2",
                        new JcePKCSPBEOutputEncryptorBuilder(NISTObjectIdentifiers.id_aes256_CBC)
                                .setIterationCount(2048)),
                Named.of(
                        "PKCS#12 PBE",
                        new JcePKCSPBEOutputEncryptorBuilder(
                                PKCSObjectIdentifiers.pbeWithSHAAnd3_KeyTripleDES_CBC)));
    }

    private static JcePKCSPBEOutputEncryptorBuilder scrypt(
            int cost, int blockSize, int parallelization) {
        return new JcePKCSPBEOutputEncryptorBuilder(
                new ScryptConfig.Builder(cost, blockSize, parallelization)
                        .withSaltLength(16)
                        .build(),
                NISTObjectIdentifiers.id_aes256_CBC);
    }

    @ParameterizedTest
    @MethodSource("outOfRangeEncryptionAlgorithms")
    void refusesKeyWithOutOfRangeEncryptionParameters(AlgorithmIdentifier encryption)
            throws Exception {
        MockMultipartFile key =
                file(
                        "privateKeyFile",
                        pem(
                                "ENCRYPTED PRIVATE KEY",
                                new EncryptedPrivateKeyInfo(encryption, new byte[32])
                                        .getEncoded()));

        assertTimeoutPreemptively(
                Duration.ofSeconds(10),
                () ->
                        assertThatThrownBy(
                                        () ->
                                                service.buildPkcs12FromPem(
                                                        key, file("certFile", certPem), PASSWORD))
                                .isInstanceOfSatisfying(
                                        ResponseStatusException.class,
                                        e ->
                                                assertThat(e.getStatusCode())
                                                        .isEqualTo(HttpStatus.BAD_REQUEST))
                                .hasMessageContaining("encryption parameters"));
    }

    static Stream<Named<AlgorithmIdentifier>> outOfRangeEncryptionAlgorithms() {
        return Stream.of(
                Named.of(
                        "scrypt cost far over limit",
                        pbes2(
                                new KeyDerivationFunc(
                                        MiscObjectIdentifiers.id_scrypt,
                                        new ScryptParams(new byte[8], 16384, 8, 20000)))),
                Named.of(
                        "scrypt cost just over limit",
                        pbes2(
                                new KeyDerivationFunc(
                                        MiscObjectIdentifiers.id_scrypt,
                                        new ScryptParams(new byte[8], 16384, 8, 9)))),
                Named.of(
                        "scrypt buffer over limit",
                        pbes2(
                                new KeyDerivationFunc(
                                        MiscObjectIdentifiers.id_scrypt,
                                        new ScryptParams(new byte[8], 2, 1, 32_769)))),
                Named.of(
                        "scrypt memory over limit",
                        pbes2(
                                new KeyDerivationFunc(
                                        MiscObjectIdentifiers.id_scrypt,
                                        new ScryptParams(new byte[8], 131072, 4, 1)))),
                Named.of(
                        "PBES2 parameters without an encryption scheme",
                        new AlgorithmIdentifier(
                                PKCSObjectIdentifiers.id_PBES2,
                                new DERSequence(
                                        new KeyDerivationFunc(
                                                PKCSObjectIdentifiers.id_PBKDF2,
                                                new PBKDF2Params(new byte[8], 2048))))),
                Named.of(
                        "PBKDF2 iterations over limit",
                        pbes2(
                                new KeyDerivationFunc(
                                        PKCSObjectIdentifiers.id_PBKDF2,
                                        new PBKDF2Params(new byte[8], 1_500_001)))),
                Named.of(
                        "PBKDF2 with an unsupported PRF",
                        pbes2(
                                new KeyDerivationFunc(
                                        PKCSObjectIdentifiers.id_PBKDF2,
                                        new PBKDF2Params(
                                                new byte[8],
                                                1_500_000,
                                                new AlgorithmIdentifier(
                                                        CryptoProObjectIdentifiers.gostR3411Hmac,
                                                        DERNull.INSTANCE))))),
                Named.of(
                        "PKCS#12 PBE iterations over limit",
                        new AlgorithmIdentifier(
                                PKCSObjectIdentifiers.pbeWithSHAAnd3_KeyTripleDES_CBC,
                                new PKCS12PBEParams(new byte[8], 1_500_001))));
    }

    private static AlgorithmIdentifier pbes2(KeyDerivationFunc kdf) {
        return new AlgorithmIdentifier(
                PKCSObjectIdentifiers.id_PBES2,
                new PBES2Parameters(
                        kdf,
                        new EncryptionScheme(
                                NISTObjectIdentifiers.id_aes256_CBC,
                                new DEROctetString(new byte[16]))));
    }

    private static MockMultipartFile file(String name, byte[] content) {
        return new MockMultipartFile(name, name + ".pem", "application/x-pem-file", content);
    }

    private static byte[] pem(String type, byte[] der) throws Exception {
        StringWriter text = new StringWriter();
        try (PemWriter writer = new PemWriter(text)) {
            writer.writeObject(new PemObject(type, der));
        }
        return text.toString().getBytes(StandardCharsets.US_ASCII);
    }
}
