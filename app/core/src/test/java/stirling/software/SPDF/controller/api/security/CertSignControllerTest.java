package stirling.software.SPDF.controller.api.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.file.Files;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.stream.Stream;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.bouncycastle.asn1.DERNull;
import org.bouncycastle.asn1.DEROctetString;
import org.bouncycastle.asn1.DERSequence;
import org.bouncycastle.asn1.cryptopro.CryptoProObjectIdentifiers;
import org.bouncycastle.asn1.misc.MiscObjectIdentifiers;
import org.bouncycastle.asn1.misc.ScryptParams;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.AuthenticatedSafe;
import org.bouncycastle.asn1.pkcs.ContentInfo;
import org.bouncycastle.asn1.pkcs.EncryptedData;
import org.bouncycastle.asn1.pkcs.EncryptedPrivateKeyInfo;
import org.bouncycastle.asn1.pkcs.EncryptionScheme;
import org.bouncycastle.asn1.pkcs.KeyDerivationFunc;
import org.bouncycastle.asn1.pkcs.PBES2Parameters;
import org.bouncycastle.asn1.pkcs.PBKDF2Params;
import org.bouncycastle.asn1.pkcs.PKCS12PBEParams;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.Pfx;
import org.bouncycastle.asn1.pkcs.PrivateKeyInfo;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.cms.CMSProcessableByteArray;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.crypto.util.ScryptConfig;
import org.bouncycastle.pkcs.PKCS8EncryptedPrivateKeyInfoBuilder;
import org.bouncycastle.pkcs.jcajce.JcePKCSPBEOutputEncryptorBuilder;
import org.bouncycastle.util.io.pem.PemReader;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.SPDF.model.api.security.CertificateInfoRequest;
import stirling.software.SPDF.model.api.security.HardwareCertificateInfo;
import stirling.software.SPDF.model.api.security.SignPDFWithCertRequest;
import stirling.software.SPDF.pdf.signature.HttpRevocationSource;
import stirling.software.SPDF.service.HardwareKeyStoreService;
import stirling.software.SPDF.service.PadesSignatureService;
import stirling.software.SPDF.service.TimestampAuthorityService;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.SignatureLogoStore;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

@ExtendWith(MockitoExtension.class)
class CertSignControllerTest {
    private static ResponseEntity<Resource> streamingOk(byte[] bytes) {
        return ResponseEntity.ok(new ByteArrayResource(bytes));
    }

    private static byte[] drainBody(ResponseEntity<Resource> response) throws java.io.IOException {
        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
        try (java.io.InputStream __in = response.getBody().getInputStream()) {
            __in.transferTo(baos);
        }
        return baos.toByteArray();
    }

    @Mock private CustomPDFDocumentFactory pdfDocumentFactory;
    @Mock private TempFileManager tempFileManager;
    @Mock private HardwareKeyStoreService hardwareKeyStoreService;
    @Mock private SignatureLogoStore signatureLogoStore;
    @Mock private HttpServletRequest httpRequest;

    @Spy
    private PadesSignatureService padesSignatureService =
            new PadesSignatureService(
                    new TimestampAuthorityService(new ApplicationProperties()),
                    new HttpRevocationSource(url -> false),
                    org.mockito.Mockito.mock(TempFileManager.class));

    @Spy private ApplicationProperties applicationProperties = offlineSigningProperties();

    private static ApplicationProperties offlineSigningProperties() {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().getSigning().setDefaultLevel("B-B");
        return properties;
    }

    @InjectMocks private CertSignController certSignController;

    private byte[] pdfBytes;
    private byte[] pfxBytes;
    private byte[] p12Bytes;
    private byte[] jksBytes;
    private byte[] pemKeyBytes;
    private byte[] pemCertBytes;
    private byte[] keyBytes;
    private byte[] crtCertBytes;
    private byte[] cerCertBytes;
    private byte[] derCertBytes;

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(tempFileManager.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            File f =
                                    Files.createTempFile("test", inv.<String>getArgument(0))
                                            .toFile();
                            TempFile tf = mock(TempFile.class);
                            lenient().when(tf.getFile()).thenReturn(f);
                            lenient().when(tf.getPath()).thenReturn(f.toPath());
                            return tf;
                        });
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            doc.save(baos);
            pdfBytes = baos.toByteArray();
        }
        ClassPathResource pfxResource = new ClassPathResource("certs/test-cert.pfx");
        try (InputStream is = pfxResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            pfxBytes = baos.toByteArray();
        }
        ClassPathResource p12Resource = new ClassPathResource("certs/test-cert.p12");
        try (InputStream is = p12Resource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            p12Bytes = baos.toByteArray();
        }
        ClassPathResource jksResource = new ClassPathResource("certs/test-cert.jks");
        try (InputStream is = jksResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            jksBytes = baos.toByteArray();
        }
        ClassPathResource pemKeyResource = new ClassPathResource("certs/test-key.pem");
        try (InputStream is = pemKeyResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            pemKeyBytes = baos.toByteArray();
        }
        ClassPathResource pemCertResource = new ClassPathResource("certs/test-cert.pem");
        try (InputStream is = pemCertResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            pemCertBytes = baos.toByteArray();
        }
        ClassPathResource keyResource = new ClassPathResource("certs/test-key.key");
        try (InputStream is = keyResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            keyBytes = baos.toByteArray();
        }
        ClassPathResource crtResource = new ClassPathResource("certs/test-cert.crt");
        try (InputStream is = crtResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            crtCertBytes = baos.toByteArray();
        }
        ClassPathResource cerResource = new ClassPathResource("certs/test-cert.cer");
        try (InputStream is = cerResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            cerCertBytes = baos.toByteArray();
        }
        ClassPathResource derCertResource = new ClassPathResource("certs/test-cert.der");
        try (InputStream is = derCertResource.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            is.transferTo(baos);
            derCertBytes = baos.toByteArray();
        }

        lenient()
                .when(pdfDocumentFactory.load(any(MultipartFile.class)))
                .thenAnswer(
                        invocation -> {
                            MultipartFile file = invocation.getArgument(0);
                            return Loader.loadPDF(file.getBytes());
                        });
    }

    @Test
    void testSignPdfWithPfx() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile pfxFile =
                new MockMultipartFile("p12File", "test-cert.pfx", "application/x-pkcs12", pfxBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PFX");
        request.setP12File(pfxFile);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void testSignPdfWithVisibleSignatureAndNoReason() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile pfxFile =
                new MockMultipartFile("p12File", "test-cert.pfx", "application/x-pkcs12", pfxBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PFX");
        request.setP12File(pfxFile);
        request.setPassword("password");
        request.setShowSignature(true);
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        try (PDDocument signed = Loader.loadPDF(drainBody(response))) {
            assertEquals(1, signed.getSignatureDictionaries().size());
        }
    }

    @Test
    void testSignPdfFailureIsNotAnsweredWithEmptyPdf() {
        MockMultipartFile notAPdf =
                new MockMultipartFile(
                        "fileInput",
                        "test.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        "not a pdf".getBytes());
        MockMultipartFile pfxFile =
                new MockMultipartFile("p12File", "test-cert.pfx", "application/x-pkcs12", pfxBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(notAPdf);
        request.setCertType("PFX");
        request.setP12File(pfxFile);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setPageNumber(1);

        assertThrows(
                java.io.IOException.class,
                () -> certSignController.signPDFWithCert(request, httpRequest));
    }

    @Test
    void testSignPdfWithPkcs12() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile p12File =
                new MockMultipartFile("p12File", "test-cert.p12", "application/x-pkcs12", p12Bytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PKCS12");
        request.setP12File(p12File);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void testSignPdfWithMissingPkcs12FileThrowsError() {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PFX");
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        IllegalArgumentException exception =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> certSignController.signPDFWithCert(request, httpRequest));

        assertTrue(exception.getMessage().contains("PKCS12 keystore"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"PKCS12", "JKS"})
    void wrongKeystorePasswordIsAnInputError(String certType) {
        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes));
        request.setCertType(certType);
        if ("JKS".equals(certType)) {
            request.setJksFile(
                    new MockMultipartFile("jksFile", "c.jks", "application/x", jksBytes));
        } else {
            request.setP12File(
                    new MockMultipartFile("p12File", "c.p12", "application/x", p12Bytes));
        }
        request.setPassword("not-the-password");

        IllegalArgumentException exception =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> certSignController.signPDFWithCert(request, httpRequest));

        assertTrue(exception.getMessage().contains("password is incorrect"));
    }

    @Test
    void testSignPdfWithJks() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile jksFile =
                new MockMultipartFile(
                        "jksFile", "test-cert.jks", "application/octet-stream", jksBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("JKS");
        request.setJksFile(jksFile);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void testSignPdfWithPem() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile keyFile =
                new MockMultipartFile(
                        "privateKeyFile", "test-key.pem", "application/x-pem-file", pemKeyBytes);
        MockMultipartFile certFile =
                new MockMultipartFile(
                        "certFile", "test-cert.pem", "application/x-pem-file", pemCertBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PEM");
        request.setPrivateKeyFile(keyFile);
        request.setCertFile(certFile);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void testSignPdfWithCrt() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile keyFile =
                new MockMultipartFile(
                        "privateKeyFile", "test-key.key", "application/x-pem-file", keyBytes);
        MockMultipartFile certFile =
                new MockMultipartFile(
                        "certFile", "test-cert.crt", "application/x-x509-ca-cert", crtCertBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PEM");
        request.setPrivateKeyFile(keyFile);
        request.setCertFile(certFile);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void testSignPdfWithCer() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile keyFile =
                new MockMultipartFile(
                        "privateKeyFile", "test-key.key", "application/x-pem-file", keyBytes);
        MockMultipartFile certFile =
                new MockMultipartFile(
                        "certFile", "test-cert.cer", "application/x-x509-ca-cert", cerCertBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PEM");
        request.setPrivateKeyFile(keyFile);
        request.setCertFile(certFile);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void testSignPdfWithDer() throws Exception {
        MockMultipartFile pdfFile =
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes);
        MockMultipartFile keyFile =
                new MockMultipartFile(
                        "privateKeyFile", "test-key.key", "application/x-pem-file", keyBytes);
        MockMultipartFile certFile =
                new MockMultipartFile(
                        "certFile", "test-cert.der", "application/x-x509-ca-cert", derCertBytes);

        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(pdfFile);
        request.setCertType("PEM");
        request.setPrivateKeyFile(keyFile);
        request.setCertFile(certFile);
        request.setPassword("password");
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertNotNull(response.getBody());
        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void certificateInfoNamesThePemHolderEvenBesideTheCountry() throws Exception {
        CertificateInfoRequest request = new CertificateInfoRequest();
        request.setCertType("PEM");
        request.setCertFile(
                new MockMultipartFile(
                        "certFile",
                        "cert.pem",
                        "text/plain",
                        unencryptedPemPair("CN=Bilogic+C=SG, O=ACME")[1]));

        HardwareCertificateInfo info = certSignController.describeCertificate(request);

        assertEquals("Bilogic", info.subjectCommonName());
    }

    @Test
    void certificateInfoReadsTheKeystoreSigningWouldUse() throws Exception {
        CertificateInfoRequest request = new CertificateInfoRequest();
        request.setCertType("PKCS12");
        request.setP12File(
                new MockMultipartFile(
                        "p12File", "test-cert.p12", "application/x-pkcs12", p12Bytes));
        request.setPassword("password");

        HardwareCertificateInfo info = certSignController.describeCertificate(request);

        assertNotNull(info.subjectCommonName());
        assertNotNull(info.sha256());
    }

    @Test
    void certificateInfoWithTheWrongPasswordSaysSo() {
        CertificateInfoRequest request = new CertificateInfoRequest();
        request.setCertType("JKS");
        request.setJksFile(
                new MockMultipartFile(
                        "jksFile", "test-cert.jks", "application/octet-stream", jksBytes));
        request.setPassword("wrong");

        IllegalArgumentException error =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> certSignController.describeCertificate(request));
        assertTrue(error.getMessage().contains("password"), error.getMessage());
    }

    /** An openssl-style unencrypted PKCS#8 key and a self-signed certificate, as PEM text. */
    private static byte[][] unencryptedPemPair() throws Exception {
        return unencryptedPemPair("CN=Chat Tester");
    }

    private static byte[][] unencryptedPemPair(String subjectDn) throws Exception {
        java.security.KeyPairGenerator generator =
                java.security.KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        java.security.KeyPair pair = generator.generateKeyPair();
        org.bouncycastle.asn1.x500.X500Name subject =
                new org.bouncycastle.asn1.x500.X500Name(subjectDn);
        java.util.Date now = new java.util.Date();
        java.security.cert.X509Certificate cert =
                new org.bouncycastle.cert.jcajce.JcaX509CertificateConverter()
                        .getCertificate(
                                new org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder(
                                                subject,
                                                java.math.BigInteger.ONE,
                                                now,
                                                new java.util.Date(now.getTime() + 86_400_000L),
                                                subject,
                                                pair.getPublic())
                                        .build(
                                                new org.bouncycastle.operator.jcajce
                                                                .JcaContentSignerBuilder(
                                                                "SHA256withRSA")
                                                        .build(pair.getPrivate())));
        return new byte[][] {
            pem("PRIVATE KEY", pair.getPrivate().getEncoded()),
            pem("CERTIFICATE", cert.getEncoded())
        };
    }

    private static byte[] pem(String type, byte[] der) throws Exception {
        java.io.StringWriter text = new java.io.StringWriter();
        try (org.bouncycastle.util.io.pem.PemWriter writer =
                new org.bouncycastle.util.io.pem.PemWriter(text)) {
            writer.writeObject(new org.bouncycastle.util.io.pem.PemObject(type, der));
        }
        return text.toString().getBytes(java.nio.charset.StandardCharsets.US_ASCII);
    }

    private SignPDFWithCertRequest unencryptedPemRequest() throws Exception {
        return unencryptedPemRequest(unencryptedPemPair());
    }

    private SignPDFWithCertRequest unencryptedPemRequest(byte[][] pemPair) throws Exception {
        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes));
        request.setCertType("PEM");
        request.setPrivateKeyFile(
                new MockMultipartFile("privateKeyFile", "key.pem", "text/plain", pemPair[0]));
        request.setCertFile(
                new MockMultipartFile("certFile", "cert.pem", "text/plain", pemPair[1]));
        request.setShowLogo(false);
        return request;
    }

    @Test
    void unencryptedPkcs8KeyWithNoPasswordSignsWithAVisibleBoxAndNoReason() throws Exception {
        SignPDFWithCertRequest request = unencryptedPemRequest();
        request.setShowSignature(true);
        request.setPageNumber(1);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void visibleSignatureForACertificateWithNoCommonNameSigns() throws Exception {
        SignPDFWithCertRequest request = unencryptedPemRequest(unencryptedPemPair("O=Example Org"));
        request.setShowSignature(true);
        request.setPageNumber(1);

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertTrue(drainBody(response).length > 0);
    }

    @ParameterizedTest
    @ValueSource(strings = {"CN=山田 太郎", "CN=Иван Петров", "O=東京"})
    void visibleSignatureShowsNamesOutsideWesternEuropeanScripts(String subject) throws Exception {
        SignPDFWithCertRequest request = unencryptedPemRequest(unencryptedPemPair(subject));
        request.setShowSignature(true);
        request.setPageNumber(1);
        request.setReason("承認 · Утверждено");

        ResponseEntity<Resource> response =
                certSignController.signPDFWithCert(request, httpRequest);

        assertTrue(drainBody(response).length > 0);
    }

    @Test
    void visibleSignatureOnAPageThatDoesNotExistIsAClearError() throws Exception {
        SignPDFWithCertRequest request = unencryptedPemRequest();
        request.setShowSignature(true);
        request.setPageNumber(5);

        IllegalArgumentException error =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> certSignController.signPDFWithCert(request, httpRequest));
        assertTrue(error.getMessage().contains("pageNumber 5"), error.getMessage());
    }

    @Test
    void testSignPdfWithUnencryptedPkcs8PemKey() throws Exception {
        ResponseEntity<Resource> response =
                signWithPemKey(
                        "test-key-pkcs8.pem", readResource("certs/test-key-pkcs8.pem"), "password");

        assertSignedByTestCert(response);
    }

    @Test
    void testSignPdfWithUnencryptedPkcs8PemKeyAndNoPassword() throws Exception {
        ResponseEntity<Resource> response =
                signWithPemKey(
                        "test-key-pkcs8.pem", readResource("certs/test-key-pkcs8.pem"), null);

        assertSignedByTestCert(response);
    }

    @Test
    void testSignPdfWithTraditionalRsaPemKey() throws Exception {
        ResponseEntity<Resource> response =
                signWithPemKey(
                        "test-key-traditional.pem",
                        readResource("certs/test-key-traditional.pem"),
                        "password");

        assertSignedByTestCert(response);
    }

    @Test
    void testSignPdfWithCertificateAsPemKeyThrowsError() {
        IllegalArgumentException exception =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> signWithPemKey("test-cert.pem", pemCertBytes, "password"));

        assertTrue(exception.getMessage().contains("PEM private key"));
    }

    @ParameterizedTest
    @MethodSource("acceptedEncryptions")
    void testSignPdfWithEncryptedPemKey(JcePKCSPBEOutputEncryptorBuilder encryption)
            throws Exception {
        PrivateKeyInfo keyInfo;
        try (PemReader reader =
                new PemReader(
                        new InputStreamReader(
                                new ByteArrayInputStream(
                                        readResource("certs/test-key-pkcs8.pem"))))) {
            keyInfo = PrivateKeyInfo.getInstance(reader.readPemObject().getContent());
        }
        byte[] encryptedKey =
                new PKCS8EncryptedPrivateKeyInfoBuilder(keyInfo)
                        .build(encryption.setProvider("BC").build("password".toCharArray()))
                        .getEncoded();

        ResponseEntity<Resource> response =
                signWithPemKey(
                        "encrypted-key.pem",
                        pem("ENCRYPTED PRIVATE KEY", encryptedKey),
                        "password");

        assertSignedByTestCert(response);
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
    void testSignPdfWithOutOfRangePemKeyEncryptionThrowsError(AlgorithmIdentifier encryption)
            throws Exception {
        byte[] key =
                pem(
                        "ENCRYPTED PRIVATE KEY",
                        new EncryptedPrivateKeyInfo(encryption, new byte[32]).getEncoded());

        IllegalArgumentException exception =
                assertTimeoutPreemptively(
                        Duration.ofSeconds(10),
                        () ->
                                assertThrows(
                                        IllegalArgumentException.class,
                                        () -> signWithPemKey("key.pem", key, "password")));

        assertTrue(exception.getMessage().contains("encryption parameters"));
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

    @ParameterizedTest
    @ValueSource(strings = {"PKCS12", "PFX", "JKS"})
    void testSignPdfWithOutOfRangeKeystoreEncryptionThrowsError(String certType) throws Exception {
        MockMultipartFile keystore =
                new MockMultipartFile("file", "c.p12", "application/x-pkcs12", outOfRangeP12());
        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes));
        request.setCertType(certType);
        request.setP12File(keystore);
        request.setJksFile(keystore);
        request.setPassword("password");

        IllegalArgumentException exception =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> certSignController.signPDFWithCert(request, httpRequest));

        assertTrue(exception.getMessage().contains("encryption parameters"));
    }

    private static byte[] outOfRangeP12() throws Exception {
        ContentInfo section =
                new ContentInfo(
                        PKCSObjectIdentifiers.encryptedData,
                        new EncryptedData(
                                PKCSObjectIdentifiers.data,
                                new AlgorithmIdentifier(
                                        PKCSObjectIdentifiers.id_PBES2,
                                        new PBES2Parameters(
                                                new KeyDerivationFunc(
                                                        PKCSObjectIdentifiers.id_PBKDF2,
                                                        new PBKDF2Params(
                                                                new byte[8], 5_000_000, 32)),
                                                new EncryptionScheme(
                                                        NISTObjectIdentifiers.id_aes256_CBC,
                                                        new DEROctetString(new byte[16])))),
                                new DEROctetString(new byte[32])));
        return new Pfx(
                        new ContentInfo(
                                PKCSObjectIdentifiers.data,
                                new DEROctetString(
                                        new AuthenticatedSafe(new ContentInfo[] {section})
                                                .getEncoded())),
                        null)
                .getEncoded();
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

    private ResponseEntity<Resource> signWithPemKey(
            String keyFileName, byte[] keyFileBytes, String password) throws Exception {
        SignPDFWithCertRequest request = new SignPDFWithCertRequest();
        request.setFileInput(
                new MockMultipartFile(
                        "fileInput", "test.pdf", MediaType.APPLICATION_PDF_VALUE, pdfBytes));
        request.setCertType("PEM");
        request.setPrivateKeyFile(
                new MockMultipartFile(
                        "privateKeyFile", keyFileName, "application/x-pem-file", keyFileBytes));
        request.setCertFile(
                new MockMultipartFile(
                        "certFile", "test-cert.pem", "application/x-pem-file", pemCertBytes));
        request.setPassword(password);
        request.setShowSignature(false);
        request.setReason("test");
        request.setLocation("test");
        request.setName("tester");
        request.setPageNumber(1);
        request.setShowLogo(false);
        return certSignController.signPDFWithCert(request, httpRequest);
    }

    // A key that doesn't match the certificate still yields a signed PDF, so check the CMS
    // signature itself against test-cert.pem.
    private void assertSignedByTestCert(ResponseEntity<Resource> response) throws Exception {
        assertNotNull(response.getBody());
        byte[] signedPdf = drainBody(response);
        X509Certificate cert =
                (X509Certificate)
                        CertificateFactory.getInstance("X.509")
                                .generateCertificate(new ByteArrayInputStream(pemCertBytes));
        try (PDDocument doc = Loader.loadPDF(signedPdf)) {
            PDSignature signature = doc.getLastSignatureDictionary();
            assertNotNull(signature);
            CMSSignedData cms =
                    new CMSSignedData(
                            new CMSProcessableByteArray(signature.getSignedContent(signedPdf)),
                            new ByteArrayInputStream(signature.getContents(signedPdf)));
            SignerInformation signer = cms.getSignerInfos().getSigners().iterator().next();
            assertTrue(signer.verify(new JcaSimpleSignerInfoVerifierBuilder().build(cert)));
        }
    }

    private static byte[] readResource(String path) throws java.io.IOException {
        try (InputStream is = new ClassPathResource(path).getInputStream()) {
            return is.readAllBytes();
        }
    }
}
