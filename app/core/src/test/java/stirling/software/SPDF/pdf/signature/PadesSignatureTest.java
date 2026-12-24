package stirling.software.SPDF.pdf.signature;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.function.Predicate;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;
import org.bouncycastle.asn1.ASN1InputStream;
import org.bouncycastle.asn1.ASN1Integer;
import org.bouncycastle.asn1.cms.AttributeTable;
import org.bouncycastle.asn1.cms.CMSAttributes;
import org.bouncycastle.asn1.cms.ContentInfo;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.IssuingDistributionPoint;
import org.bouncycastle.asn1.x509.ReasonFlags;
import org.bouncycastle.cms.CMSProcessableByteArray;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.tsp.TimeStampToken;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.controller.api.security.CertSignController;
import stirling.software.SPDF.service.PadesSignatureService;
import stirling.software.SPDF.service.TimestampAuthorityService;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.signing.SignatureProfile;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

class PadesSignatureTest {

    private static final char[] PASSWORD = "changeit".toCharArray();

    @TempDir static Path tempDir;

    private static TestTrustServices trust;
    private static CustomPDFDocumentFactory factory;
    private static TempFileManager tempFiles;
    private static TimestampAuthorityService timestampAuthority;

    @BeforeAll
    static void setUp() throws Exception {
        trust = new TestTrustServices();
        factory = mock(CustomPDFDocumentFactory.class);
        when(factory.load(any(MultipartFile.class)))
                .thenAnswer(inv -> Loader.loadPDF(((MultipartFile) inv.getArgument(0)).getBytes()));
        tempFiles = mock(TempFileManager.class);
        when(tempFiles.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            Path file = Files.createTempFile(tempDir, "pades", ".pdf");
                            TempFile temp = mock(TempFile.class);
                            when(temp.getPath()).thenReturn(file);
                            when(temp.getFile()).thenReturn(file.toFile());
                            return temp;
                        });
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().getTimestamp().setCustomTsaUrls(List.of(trust.tsaUrl()));
        timestampAuthority = new TimestampAuthorityService(properties);
    }

    @AfterAll
    static void tearDown() {
        trust.close();
    }

    private static PadesSignatureService pades(RevocationSource revocation) {
        return new PadesSignatureService(
                timestampAuthority,
                revocation != null ? revocation : new HttpRevocationSource(url -> true),
                tempFiles);
    }

    private static byte[] blankPdf() throws Exception {
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        }
    }

    private static byte[] sign(byte[] pdf, SignatureProfile requested) throws Exception {
        return sign(pdf, requested, trust.sealKeyStore(PASSWORD), null);
    }

    private static byte[] sign(
            byte[] pdf, SignatureProfile requested, KeyStore keyStore, RevocationSource revocation)
            throws Exception {
        return signed(pdf, requested, keyStore, pades(revocation)).pdf();
    }

    private record Signed(byte[] pdf, PadesLevel level) {}

    private static Signed signed(
            byte[] pdf,
            SignatureProfile requested,
            KeyStore keyStore,
            PadesSignatureService service)
            throws Exception {
        return signed(pdf, requested, keyStore, service, null);
    }

    private static Signed signed(
            byte[] pdf,
            SignatureProfile requested,
            KeyStore keyStore,
            PadesSignatureService service,
            String fieldName)
            throws Exception {
        SignatureProfile profile = service.resolve(requested);
        CertSignController.CreateSignature signer =
                new CertSignController.CreateSignature(keyStore, PASSWORD);
        PadesSignatureService.Attempt attempt = service.configure(signer, profile);
        Path signatureOnly = Files.createTempFile(tempDir, "signed", ".pdf");
        try (var out = Files.newOutputStream(signatureOnly)) {
            CertSignController.sign(
                    factory,
                    new MockMultipartFile("file", "in.pdf", "application/pdf", pdf),
                    out,
                    signer,
                    fieldName != null,
                    null,
                    null,
                    fieldName,
                    "Stirling",
                    "Online",
                    "Approved",
                    false,
                    profile);
        }
        ByteArrayOutputStream extended = new ByteArrayOutputStream();
        PadesLevel achieved = service.extend(signatureOnly, extended, profile, attempt);
        return new Signed(extended.toByteArray(), achieved);
    }

    private static SignatureProfile level(PadesLevel level) {
        return SignatureProfile.strict(level, trust.tsaUrl(), 0);
    }

    private static SignerInformation verifiedSigner(byte[] signedPdf, PDSignature signature)
            throws Exception {
        byte[] cms;
        try (ASN1InputStream in = new ASN1InputStream(signature.getContents())) {
            cms = ContentInfo.getInstance(in.readObject()).getEncoded();
        }
        CMSSignedData data =
                new CMSSignedData(
                        new CMSProcessableByteArray(signature.getSignedContent(signedPdf)), cms);
        SignerInformation signer = data.getSignerInfos().getSigners().iterator().next();
        assertThat(signer.verify(new JcaSimpleSignerInfoVerifierBuilder().build(trust.seal.cert())))
                .isTrue();
        return signer;
    }

    private static PDSignature approvalSignature(PDDocument doc) throws IOException {
        return doc.getSignatureDictionaries().stream()
                .filter(s -> "ETSI.CAdES.detached".equals(s.getSubFilter()))
                .reduce((first, second) -> second)
                .orElseThrow();
    }

    private static COSDictionary dss(PDDocument doc) {
        return doc.getDocumentCatalog().getCOSObject().getCOSDictionary(COSName.getPDFName("DSS"));
    }

    @Test
    @DisplayName("B-B: CAdES subfilter, signing-certificate-v2, no CMS signing-time, no TSA call")
    void baseline() throws Exception {
        int timestampsBefore = trust.timestampRequests.get();
        byte[] signed = sign(blankPdf(), SignatureProfile.BASELINE);

        try (PDDocument doc = Loader.loadPDF(signed)) {
            PDSignature signature = doc.getLastSignatureDictionary();
            assertThat(signature.getSubFilter()).isEqualTo("ETSI.CAdES.detached");
            assertThat(signature.getSignDate()).isNotNull();
            AttributeTable attributes = verifiedSigner(signed, signature).getSignedAttributes();
            assertThat(attributes.get(PKCSObjectIdentifiers.id_aa_signingCertificateV2))
                    .isNotNull();
            assertThat(attributes.get(CMSAttributes.signingTime)).isNull();
            assertThat(doc.getDocumentCatalog().getCOSObject().getItem(COSName.PERMS)).isNull();
            assertThat(dss(doc)).isNull();
        }
        assertThat(trust.timestampRequests.get()).isEqualTo(timestampsBefore);
    }

    @Test
    @DisplayName("B-T: the signature timestamp covers the signature value")
    void timestamped() throws Exception {
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_T));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            SignerInformation signer = verifiedSigner(signed, doc.getLastSignatureDictionary());
            var stamp =
                    signer.getUnsignedAttributes()
                            .get(PKCSObjectIdentifiers.id_aa_signatureTimeStampToken);
            assertThat(stamp).isNotNull();
            TimeStampToken token =
                    new TimeStampToken(
                            new CMSSignedData(
                                    stamp.getAttrValues()
                                            .getObjectAt(0)
                                            .toASN1Primitive()
                                            .getEncoded()));
            token.validate(new JcaSimpleSignerInfoVerifierBuilder().build(trust.tsa.cert()));
            assertThat(token.getTimeStampInfo().getMessageImprintDigest())
                    .isEqualTo(MessageDigest.getInstance("SHA-256").digest(signer.getSignature()));
            assertThat(dss(doc)).isNull();
        }
    }

    @Test
    @DisplayName("B-LT: a DSS with the signer and TSA chains and their OCSP responses")
    void longTerm() throws Exception {
        byte[] signatureOnly = sign(blankPdf(), level(PadesLevel.B_T));
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LT));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            verifiedSigner(signed, doc.getLastSignatureDictionary());
            COSDictionary dss = dss(doc);
            assertThat(dss).isNotNull();
            assertThat(dss.getCOSArray(COSName.getPDFName("Certs")).size())
                    .as("signer, intermediate, root and TSA certificates")
                    .isGreaterThanOrEqualTo(4);
            assertThat(dss.getCOSArray(COSName.getPDFName("OCSPs")).size())
                    .as("OCSP for the signer, the intermediate and the TSA certificate")
                    .isGreaterThanOrEqualTo(3);
            assertThat(dss.getCOSDictionary(COSName.getPDFName("VRI")).size()).isEqualTo(1);
        }
        assertThat(eofCount(signed)).as("original, signature, DSS").isEqualTo(3);
        assertThat(signatureOnly.length).isLessThan(signed.length);
    }

    @Test
    @DisplayName("B-LTA: a document timestamp is appended after the DSS")
    void archiveTimestamp() throws Exception {
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LTA));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            List<PDSignature> signatures = doc.getSignatureDictionaries();
            assertThat(signatures).hasSize(2);
            PDSignature archive = doc.getLastSignatureDictionary();
            assertThat(archive.getSubFilter()).isEqualTo("ETSI.RFC3161");
            assertThat(archive.getCOSObject().getCOSName(COSName.TYPE))
                    .isEqualTo(COSName.DOC_TIME_STAMP);
            assertThat(dss(doc)).isNotNull();
            verifiedSigner(signed, approvalSignature(doc));

            TimeStampToken token =
                    new TimeStampToken(
                            new CMSSignedData(
                                    new ASN1InputStream(archive.getContents())
                                            .readObject()
                                            .getEncoded()));
            token.validate(new JcaSimpleSignerInfoVerifierBuilder().build(trust.tsa.cert()));
            assertThat(token.getTimeStampInfo().getMessageImprintDigest())
                    .isEqualTo(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(archive.getSignedContent(signed)));
        }
        assertThat(eofCount(signed)).as("original, signature, DSS, archive timestamp").isEqualTo(4);
    }

    @Test
    @DisplayName("certification sets DocMDP with the requested permissions")
    void certifies() throws Exception {
        byte[] signed =
                sign(blankPdf(), SignatureProfile.strict(PadesLevel.B_LT, trust.tsaUrl(), 2));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            PDSignature signature = doc.getLastSignatureDictionary();
            verifiedSigner(signed, signature);
            COSDictionary perms =
                    doc.getDocumentCatalog().getCOSObject().getCOSDictionary(COSName.PERMS);
            assertThat(perms.getDictionaryObject(COSName.DOCMDP))
                    .isSameAs(signature.getCOSObject());
            COSDictionary reference =
                    (COSDictionary)
                            ((COSArray) signature.getCOSObject().getDictionaryObject("Reference"))
                                    .getObject(0);
            assertThat(
                            reference
                                    .getCOSDictionary(COSName.getPDFName("TransformParams"))
                                    .getInt(COSName.P))
                    .isEqualTo(2);
        }
    }

    @Test
    @DisplayName("a signed document cannot be certified")
    void refusesToCertifySignedDocument() throws Exception {
        byte[] once = sign(blankPdf(), SignatureProfile.BASELINE);

        assertThatThrownBy(() -> sign(once, SignatureProfile.strict(PadesLevel.B_B, null, 1)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("already signed");
    }

    @Test
    @DisplayName("a second signature on a certified document stays valid alongside the first")
    void countersignsCertifiedDocument() throws Exception {
        byte[] certified = sign(blankPdf(), SignatureProfile.strict(PadesLevel.B_B, null, 2));
        byte[] twice = sign(certified, level(PadesLevel.B_LT));

        try (PDDocument doc = Loader.loadPDF(twice)) {
            List<PDSignature> signatures = doc.getSignatureDictionaries();
            assertThat(signatures).hasSize(2);
            verifiedSigner(twice, signatures.get(0));
            verifiedSigner(twice, signatures.get(1));
        }
    }

    @Test
    @DisplayName("B-LT covers the new signature when it fills a field listed before a signed one")
    void longTermCoversSignatureInEarlierField() throws Exception {
        byte[] fields;
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage();
            doc.addPage(page);
            PDAcroForm form = new PDAcroForm(doc);
            doc.getDocumentCatalog().setAcroForm(form);
            for (String name : List.of("First", "Second")) {
                PDSignatureField field = new PDSignatureField(form);
                field.setPartialName(name);
                PDAnnotationWidget widget = field.getWidgets().getFirst();
                widget.setRectangle(new PDRectangle(50, name.equals("First") ? 50 : 200, 200, 80));
                widget.setPage(page);
                page.getAnnotations().add(widget);
                form.getFields().add(field);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            fields = out.toByteArray();
        }
        KeyStore keyStore = trust.sealKeyStore(PASSWORD);
        byte[] secondSigned =
                signed(fields, SignatureProfile.BASELINE, keyStore, pades(null), "Second").pdf();
        byte[] signed =
                signed(secondSigned, level(PadesLevel.B_LT), keyStore, pades(null), "First").pdf();

        try (PDDocument doc = Loader.loadPDF(signed)) {
            PDSignature first =
                    ((PDSignatureField)
                                    doc.getDocumentCatalog().getAcroForm(null).getField("First"))
                            .getSignature();
            String vriKey =
                    HexFormat.of()
                            .withUpperCase()
                            .formatHex(
                                    MessageDigest.getInstance("SHA-1").digest(first.getContents()));
            assertThat(dss(doc).getCOSDictionary(COSName.getPDFName("VRI")).keySet())
                    .containsExactly(COSName.getPDFName(vriKey));
        }
    }

    @Test
    @DisplayName("B-LT fetches issuers a leaf-only keystore leaves out")
    void completesChainFromAuthorityInfoAccess() throws Exception {
        int issuerRequestsBefore = trust.issuerRequests.get();
        byte[] signed =
                sign(blankPdf(), level(PadesLevel.B_LT), trust.leafOnlyKeyStore(PASSWORD), null);

        try (PDDocument doc = Loader.loadPDF(signed)) {
            COSDictionary dss = dss(doc);
            assertThat(dss.getCOSArray(COSName.getPDFName("Certs")).size())
                    .isGreaterThanOrEqualTo(4);
            assertThat(dss.getCOSArray(COSName.getPDFName("OCSPs")).size())
                    .isGreaterThanOrEqualTo(3);
        }
        assertThat(trust.issuerRequests.get()).isGreaterThan(issuerRequestsBefore);
    }

    @Test
    @DisplayName("B-LT is refused, not silently weakened, when revocation data is unavailable")
    void refusesIncompleteLongTermData() throws Exception {
        RevocationSource down =
                new RevocationSource() {
                    @Override
                    public byte[] fetchOcsp(
                            X509Certificate cert, X509Certificate issuer, Predicate<byte[]> accept)
                            throws IOException {
                        throw new IOException("responder down");
                    }

                    @Override
                    public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept) {
                        return null;
                    }
                };

        assertThatThrownBy(
                        () ->
                                sign(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        down))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("CN=Stirling PDF Test Seal");
    }

    @Test
    @DisplayName("revocation URLs the SSRF policy refuses are never fetched")
    void honoursUrlPolicy() throws Exception {
        int ocspBefore = trust.ocspRequests.get();
        RevocationSource refuseAll = new HttpRevocationSource(url -> false);

        assertThatThrownBy(
                        () ->
                                sign(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        refuseAll))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(trust.ocspRequests.get()).isEqualTo(ocspBefore);
    }

    @Test
    @DisplayName("certificates without an OCSP answer get their CRLs embedded instead")
    void fallsBackToCrls() throws Exception {
        HttpRevocationSource http = new HttpRevocationSource(url -> true);
        RevocationSource crlOnly =
                new RevocationSource() {
                    @Override
                    public byte[] fetchOcsp(
                            X509Certificate cert,
                            X509Certificate issuer,
                            Predicate<byte[]> accept) {
                        return null;
                    }

                    @Override
                    public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept)
                            throws IOException {
                        return http.fetchCrl(cert, accept);
                    }
                };
        byte[] signed =
                sign(blankPdf(), level(PadesLevel.B_LT), trust.sealKeyStore(PASSWORD), crlOnly);

        try (PDDocument doc = Loader.loadPDF(signed)) {
            COSDictionary dss = dss(doc);
            assertThat(dss.getCOSArray(COSName.getPDFName("OCSPs")).size()).isZero();
            assertThat(dss.getCOSArray(COSName.getPDFName("CRLs")).size())
                    .as("signer, intermediate and TSA certificates")
                    .isEqualTo(3);
        }
    }

    @Test
    @DisplayName("out-of-date evidence from one source is passed over for a current one")
    void triesNextEvidenceAfterStale() throws Exception {
        HttpRevocationSource http = new HttpRevocationSource(url -> true);
        RevocationSource staleThenCurrent =
                new RevocationSource() {
                    @Override
                    public byte[] fetchOcsp(
                            X509Certificate cert,
                            X509Certificate issuer,
                            Predicate<byte[]> accept) {
                        return null;
                    }

                    @Override
                    public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept)
                            throws IOException {
                        trust.staleEvidence = true;
                        byte[] stale = http.fetchCrl(cert, body -> true);
                        trust.staleEvidence = false;
                        byte[] current = http.fetchCrl(cert, body -> true);
                        for (byte[] candidate : List.of(stale, current)) {
                            if (accept.test(candidate)) {
                                return candidate;
                            }
                        }
                        return null;
                    }
                };

        byte[] signed =
                sign(
                        blankPdf(),
                        level(PadesLevel.B_LT),
                        trust.sealKeyStore(PASSWORD),
                        staleThenCurrent);

        try (PDDocument doc = Loader.loadPDF(signed)) {
            assertThat(dss(doc).getCOSArray(COSName.getPDFName("CRLs")).size()).isEqualTo(3);
        }
    }

    @Test
    @DisplayName("each extension is incremental: earlier revisions are byte-identical")
    void extensionIsIncremental() throws Exception {
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LTA));
        try (PDDocument doc = Loader.loadPDF(signed)) {
            int[] range = approvalSignature(doc).getByteRange();
            int signedRevisionEnd = range[2] + range[3];
            byte[] signatureRevision = Arrays.copyOf(signed, signedRevisionEnd);
            try (PDDocument first = Loader.loadPDF(signatureRevision)) {
                verifiedSigner(signatureRevision, first.getLastSignatureDictionary());
            }
        }
    }

    @Test
    @DisplayName("a TSA outside the allowlist is refused before signing")
    void refusesUnlistedTsa() {
        PadesSignatureService service = pades(null);

        assertThatThrownBy(
                        () ->
                                service.resolve(
                                        SignatureProfile.strict(
                                                PadesLevel.B_T, "http://169.254.169.254/tsa", 0)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not in the allowed list");
    }

    private static final RevocationSource REVOCATION_DOWN =
            new RevocationSource() {
                @Override
                public byte[] fetchOcsp(
                        X509Certificate cert, X509Certificate issuer, Predicate<byte[]> accept)
                        throws IOException {
                    throw new IOException("responder down");
                }

                @Override
                public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept) {
                    return null;
                }
            };

    private static final String UNREACHABLE_TSA = "http://127.0.0.1:9/tsa";

    private static PadesSignatureService padesWithUnreachableTsa() {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().getTimestamp().setCustomTsaUrls(List.of(UNREACHABLE_TSA));
        return new PadesSignatureService(
                new TimestampAuthorityService(properties),
                new HttpRevocationSource(url -> true),
                tempFiles);
    }

    private static boolean hasSignatureTimestamp(byte[] pdf) throws Exception {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            AttributeTable unsigned =
                    verifiedSigner(pdf, approvalSignature(doc)).getUnsignedAttributes();
            return unsigned != null
                    && unsigned.get(PKCSObjectIdentifiers.id_aa_signatureTimeStampToken) != null;
        }
    }

    @Test
    @DisplayName("automatic reaches B-LT when the TSA and revocation data are available")
    void automaticReachesLongTerm() throws Exception {
        Signed result =
                signed(
                        blankPdf(),
                        SignatureProfile.automatic(PadesLevel.B_B, trust.tsaUrl(), 0),
                        trust.sealKeyStore(PASSWORD),
                        pades(null));

        assertThat(result.level()).isEqualTo(PadesLevel.B_LT);
        assertThat(hasSignatureTimestamp(result.pdf())).isTrue();
        try (PDDocument doc = Loader.loadPDF(result.pdf())) {
            assertThat(dss(doc)).isNotNull();
        }
    }

    @Test
    @DisplayName("automatic keeps a timestamped signature when revocation data is unavailable")
    void automaticFallsBackToTimestamp() throws Exception {
        Signed result =
                signed(
                        blankPdf(),
                        SignatureProfile.automatic(PadesLevel.B_B, trust.tsaUrl(), 0),
                        trust.sealKeyStore(PASSWORD),
                        pades(REVOCATION_DOWN));

        assertThat(result.level()).isEqualTo(PadesLevel.B_T);
        assertThat(hasSignatureTimestamp(result.pdf())).isTrue();
        try (PDDocument doc = Loader.loadPDF(result.pdf())) {
            assertThat(dss(doc)).isNull();
        }
    }

    @Test
    @DisplayName("automatic still signs when the TSA cannot be reached")
    void automaticFallsBackToBaseline() throws Exception {
        Signed result =
                signed(
                        blankPdf(),
                        SignatureProfile.automatic(PadesLevel.B_B, UNREACHABLE_TSA, 0),
                        trust.sealKeyStore(PASSWORD),
                        padesWithUnreachableTsa());

        assertThat(result.level()).isEqualTo(PadesLevel.B_B);
        assertThat(hasSignatureTimestamp(result.pdf())).isFalse();
    }

    @Test
    @DisplayName("automatic signs offline when no TSA is configured; an explicit B-T still fails")
    void automaticWithoutTsaStaysOffline() throws Exception {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().getTimestamp().setDefaultTsaUrl("");
        PadesSignatureService service =
                new PadesSignatureService(
                        new TimestampAuthorityService(properties),
                        new HttpRevocationSource(url -> true),
                        tempFiles);
        int timestampsBefore = trust.timestampRequests.get();

        Signed result =
                signed(
                        blankPdf(),
                        SignatureProfile.automatic(PadesLevel.B_B, null, 0),
                        trust.sealKeyStore(PASSWORD),
                        service);

        assertThat(result.level()).isEqualTo(PadesLevel.B_B);
        assertThat(trust.timestampRequests.get()).isEqualTo(timestampsBefore);
        assertThatThrownBy(() -> service.resolve(SignatureProfile.strict(PadesLevel.B_T, null, 0)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("No time-stamp authority is configured");
    }

    @Test
    @DisplayName("automatic never falls below its floor")
    void automaticHonoursFloor() {
        assertThatThrownBy(
                        () ->
                                signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_T, UNREACHABLE_TSA, 0),
                                        trust.sealKeyStore(PASSWORD),
                                        padesWithUnreachableTsa()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(UNREACHABLE_TSA);
        assertThatThrownBy(
                        () ->
                                signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_LT, trust.tsaUrl(), 0),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(REVOCATION_DOWN)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("an explicit level reports the level it built")
    void reportsExplicitLevel() throws Exception {
        assertThat(
                        signed(
                                        blankPdf(),
                                        level(PadesLevel.B_LTA),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(null))
                                .level())
                .isEqualTo(PadesLevel.B_LTA);
        assertThat(
                        signed(
                                        blankPdf(),
                                        SignatureProfile.BASELINE,
                                        trust.sealKeyStore(PASSWORD),
                                        pades(null))
                                .level())
                .isEqualTo(PadesLevel.B_B);
    }

    @Test
    @DisplayName("the archive timestamp adds no appearance, so a no-changes certification holds")
    void archiveTimestampKeepsNoChangesCertification() throws Exception {
        byte[] signed =
                sign(blankPdf(), SignatureProfile.strict(PadesLevel.B_LTA, trust.tsaUrl(), 1));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            var timestampField =
                    doc.getSignatureFields().stream()
                            .filter(
                                    f ->
                                            f.getSignature() != null
                                                    && "ETSI.RFC3161"
                                                            .equals(
                                                                    f.getSignature()
                                                                            .getSubFilter()))
                            .findFirst()
                            .orElseThrow();
            assertThat(timestampField.getWidgets())
                    .allSatisfy(
                            w -> assertThat(w.getCOSObject().containsKey(COSName.AP)).isFalse());
            COSDictionary perms =
                    doc.getDocumentCatalog().getCOSObject().getCOSDictionary(COSName.PERMS);
            assertThat(perms.getDictionaryObject(COSName.DOCMDP)).isNotNull();
        }
    }

    @org.junit.jupiter.api.AfterEach
    void resetTrustServices() {
        trust.resetBehaviour();
    }

    @Test
    @DisplayName("out-of-date OCSP responses and CRLs are not long-term evidence")
    void refusesStaleEvidence() {
        trust.staleEvidence = true;

        assertThatThrownBy(() -> sign(blankPdf(), level(PadesLevel.B_LT)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("OCSP response is out of date")
                .hasMessageContaining("CRL is out of date");
    }

    @Test
    @DisplayName("automatic keeps B-T when the only evidence is out of date")
    void automaticFallsBackFromStaleEvidence() throws Exception {
        trust.staleEvidence = true;

        assertThat(
                        signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_B, trust.tsaUrl(), 0),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(null))
                                .level())
                .isEqualTo(PadesLevel.B_T);
    }

    private static RevocationSource crlOnly() {
        HttpRevocationSource http = new HttpRevocationSource(url -> true);
        return new RevocationSource() {
            @Override
            public byte[] fetchOcsp(
                    X509Certificate cert, X509Certificate issuer, Predicate<byte[]> accept) {
                return null;
            }

            @Override
            public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept)
                    throws IOException {
                return http.fetchCrl(cert, accept);
            }

            @Override
            public byte[] fetchReasonLimitedCrl(X509Certificate cert, Predicate<byte[]> accept)
                    throws IOException {
                return http.fetchReasonLimitedCrl(cert, accept);
            }
        };
    }

    private static RevocationSource ocspOnly() {
        HttpRevocationSource http = new HttpRevocationSource(url -> true);
        return new RevocationSource() {
            @Override
            public byte[] fetchOcsp(
                    X509Certificate cert, X509Certificate issuer, Predicate<byte[]> accept)
                    throws IOException {
                return http.fetchOcsp(cert, issuer, accept);
            }

            @Override
            public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept) {
                return null;
            }
        };
    }

    @Test
    @DisplayName("a delta CRL is not complete evidence, so B-LT is refused without OCSP")
    void refusesDeltaCrl() throws Exception {
        trust.extraCrlExtension =
                new Extension(Extension.deltaCRLIndicator, true, new ASN1Integer(1).getEncoded());

        assertThatThrownBy(
                        () ->
                                sign(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        crlOnly()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("delta CRL");
    }

    @Test
    @DisplayName("automatic falls back to B-T when the only CRLs are delta CRLs")
    void automaticFallsBackFromDeltaCrl() throws Exception {
        trust.extraCrlExtension =
                new Extension(Extension.deltaCRLIndicator, true, new ASN1Integer(1).getEncoded());

        assertThat(
                        signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_B, trust.tsaUrl(), 0),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(crlOnly()))
                                .level())
                .isEqualTo(PadesLevel.B_T);
    }

    @Test
    @DisplayName("a CRL limited to some revocation reasons is refused as B-LT evidence")
    void refusesPartialReasonCrl() throws Exception {
        trust.extraCrlExtension =
                new Extension(
                        Extension.issuingDistributionPoint,
                        true,
                        new IssuingDistributionPoint(
                                        null,
                                        false,
                                        false,
                                        new ReasonFlags(ReasonFlags.keyCompromise),
                                        false,
                                        false)
                                .getEncoded());

        assertThatThrownBy(
                        () ->
                                sign(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        crlOnly()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("only some revocation reasons");
    }

    @Test
    @DisplayName("a revocation listed on a reason-limited CRL still refuses the signer")
    void refusesRevocationOnPartialReasonCrl() throws Exception {
        trust.revokeSeal = true;
        trust.extraCrlExtension =
                new Extension(
                        Extension.issuingDistributionPoint,
                        true,
                        new IssuingDistributionPoint(
                                        null,
                                        false,
                                        false,
                                        new ReasonFlags(ReasonFlags.keyCompromise),
                                        false,
                                        false)
                                .getEncoded());

        assertThatThrownBy(
                        () ->
                                signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_B, trust.tsaUrl(), 0),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(crlOnly())))
                .isInstanceOf(RevokedCertificateException.class)
                .hasMessageContaining("CN=Stirling PDF Test Seal");
    }

    @Test
    @DisplayName("a delegated OCSP responder's own revocation status is embedded")
    void embedsDelegatedResponderEvidence() throws Exception {
        X509Certificate responder = trust.delegateOcsp(false).cert();
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LT));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            COSDictionary dss = dss(doc);
            assertThat(dssCertificates(dss)).contains(responder);
            assertThat(dss.getCOSArray(COSName.getPDFName("CRLs")).size())
                    .as("the responder's status, from its issuer's CRL")
                    .isEqualTo(1);
        }
    }

    @Test
    @DisplayName("a delegated OCSP responder marked nocheck needs no revocation evidence")
    void skipsEvidenceForNoCheckResponder() throws Exception {
        X509Certificate responder = trust.delegateOcsp(true).cert();
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LT));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            COSDictionary dss = dss(doc);
            assertThat(dssCertificates(dss)).contains(responder);
            assertThat(dss.getCOSArray(COSName.getPDFName("CRLs")).size()).isZero();
        }
    }

    @Test
    @DisplayName("B-LT is refused when a delegated responder's status cannot be checked")
    void refusesUncheckedDelegatedResponder() throws Exception {
        trust.delegateOcsp(false);

        assertThatThrownBy(
                        () ->
                                sign(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        ocspOnly()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("CN=Test OCSP Responder");
    }

    @Test
    @DisplayName("an unverifiable delegated responder's answer is dropped for the issuer's CRL")
    void fallsBackToCrlWhenResponderUnverifiable() throws Exception {
        X509Certificate responder = trust.delegateOcsp(false, false).cert();
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LT));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            COSDictionary dss = dss(doc);
            assertThat(dssCertificates(dss)).doesNotContain(responder);
            assertThat(dss.getCOSArray(COSName.getPDFName("CRLs")).size())
                    .as("the signer's and the TSA's status, from the intermediate's CRL")
                    .isEqualTo(2);
        }
    }

    @Test
    @DisplayName("a nocheck delegated responder naming no revocation source is accepted")
    void acceptsNoCheckResponderWithoutRevocationUrls() throws Exception {
        X509Certificate responder = trust.delegateOcsp(true, false).cert();
        byte[] signed =
                sign(blankPdf(), level(PadesLevel.B_LT), trust.sealKeyStore(PASSWORD), ocspOnly());

        try (PDDocument doc = Loader.loadPDF(signed)) {
            assertThat(dssCertificates(dss(doc))).contains(responder);
        }
    }

    @Test
    @DisplayName("two delegated responders vouching for each other are not evidence")
    void refusesResponderCycle() throws Exception {
        trust.delegateOcspInCycle();

        assertThatThrownBy(
                        () ->
                                sign(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        ocspOnly()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("depends on itself");
    }

    @Test
    @DisplayName("a responder cycle is broken by the responders' own CRLs")
    void resolvesResponderCycleThroughCrls() throws Exception {
        trust.delegateOcspInCycle();

        assertThat(
                        signed(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(null))
                                .level())
                .isEqualTo(PadesLevel.B_LT);
    }

    @Test
    @DisplayName("a revocation published only at a reason-limited CRL location refuses the signer")
    void refusesRevocationAtReasonLimitedDistributionPoint() throws Exception {
        KeyStore keyStore = trust.reasonLimitedKeyStore(PASSWORD);
        trust.revokedSerial = ((X509Certificate) keyStore.getCertificate("seal")).getSerialNumber();

        assertThatThrownBy(
                        () ->
                                signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_B, trust.tsaUrl(), 0),
                                        keyStore,
                                        pades(crlOnly())))
                .isInstanceOf(RevokedCertificateException.class)
                .hasMessageContaining("Reason-Limited Seal");
    }

    @Test
    @DisplayName("a nocheck responder bundled with the signer needs no revocation evidence")
    void acceptsBundledNoCheckResponder() throws Exception {
        X509Certificate responder = trust.bundleResponderInTimestamps();
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LT));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            assertThat(dssCertificates(dss(doc))).contains(responder);
        }
    }

    @Test
    @DisplayName("a signer carrying the nocheck extension is still checked for revocation")
    void refusesRevokedSignerWithNoCheck() throws Exception {
        KeyStore keyStore = trust.noCheckSignerKeyStore(PASSWORD);
        trust.revokedSerial = ((X509Certificate) keyStore.getCertificate("seal")).getSerialNumber();

        assertThatThrownBy(
                        () ->
                                signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_B, trust.tsaUrl(), 0),
                                        keyStore,
                                        pades(null)))
                .isInstanceOf(RevokedCertificateException.class)
                .hasMessageContaining("NoCheck Seal");
    }

    @Test
    @DisplayName("a revoked answer from an unverifiable responder gives way to the issuer's CRL")
    void ignoresRevokedAnswerFromUnverifiableResponder() throws Exception {
        trust.delegateOcsp(false, false);
        trust.revokeSealOnOcspOnly = true;

        assertThat(
                        signed(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(null))
                                .level())
                .isEqualTo(PadesLevel.B_LT);
    }

    @Test
    @DisplayName("a revoked answer from a verified delegated responder refuses the signer")
    void refusesRevokedAnswerFromVerifiedResponder() throws Exception {
        trust.delegateOcsp(false);
        trust.revokeSealOnOcspOnly = true;

        assertThatThrownBy(
                        () ->
                                signed(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(null)))
                .isInstanceOf(RevokedCertificateException.class);
    }

    private static List<X509Certificate> dssCertificates(COSDictionary dss) throws Exception {
        CertificateFactory factory = CertificateFactory.getInstance("X.509");
        List<X509Certificate> certs = new ArrayList<>();
        for (COSBase entry : dss.getCOSArray(COSName.getPDFName("Certs"))) {
            try (InputStream in =
                    ((COSStream) ((COSObject) entry).getObject()).createInputStream()) {
                certs.add((X509Certificate) factory.generateCertificate(in));
            }
        }
        return certs;
    }

    @Test
    @DisplayName("a CRL published only for some reasons is not B-LT evidence")
    void refusesReasonLimitedDistributionPoint() {
        assertThatThrownBy(
                        () ->
                                sign(
                                        blankPdf(),
                                        level(PadesLevel.B_LT),
                                        trust.reasonLimitedKeyStore(PASSWORD),
                                        crlOnly()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Reason-Limited Seal");
    }

    @Test
    @DisplayName("automatic falls back to B-T when the CRL is published only for some reasons")
    void automaticFallsBackFromReasonLimitedDistributionPoint() throws Exception {
        assertThat(
                        signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_B, trust.tsaUrl(), 0),
                                        trust.reasonLimitedKeyStore(PASSWORD),
                                        pades(crlOnly()))
                                .level())
                .isEqualTo(PadesLevel.B_T);
    }

    @Test
    @DisplayName("a reason-limited distribution point is never fetched")
    void skipsReasonLimitedDistributionPoint() throws Exception {
        X509Certificate limited =
                (X509Certificate) trust.reasonLimitedKeyStore(PASSWORD).getCertificate("seal");

        assertThat(HttpRevocationSource.declaredDistributionPoints(limited)).hasSize(1);
        assertThat(HttpRevocationSource.distributionPoints(limited)).isEmpty();
    }

    @Test
    @DisplayName(
            "an OCSP response not signed by the issuer is not evidence; the CRL is used instead")
    void ignoresOcspFromUntrustedSigner() throws Exception {
        trust.ocspSignedByStranger = true;
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LT));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            COSDictionary dss = dss(doc);
            assertThat(dss.getCOSArray(COSName.getPDFName("OCSPs")).size()).isZero();
            assertThat(dss.getCOSArray(COSName.getPDFName("CRLs")).size()).isEqualTo(3);
        }
    }

    @Test
    @DisplayName("a revoked signing certificate is refused, even by automatic")
    void refusesRevokedCertificate() {
        trust.revokeSeal = true;

        assertThatThrownBy(
                        () ->
                                signed(
                                        blankPdf(),
                                        SignatureProfile.automatic(
                                                PadesLevel.B_B, trust.tsaUrl(), 0),
                                        trust.sealKeyStore(PASSWORD),
                                        pades(null)))
                .isInstanceOf(RevokedCertificateException.class)
                .hasMessageContaining("CN=Stirling PDF Test Seal")
                .hasMessageContaining("revoked");
    }

    @Test
    @DisplayName("a timestamp not signed by its timestamping certificate is refused")
    void refusesForgedTimestamp() {
        trust.forgeTimestamps = true;

        assertThatThrownBy(() -> sign(blankPdf(), level(PadesLevel.B_T)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("invalid timestamp");
    }

    @Test
    @DisplayName("automatic signs within its time budget when the CA's servers never answer")
    void automaticIsNotHeldUpByUnresponsiveServers() throws Exception {
        List<Duration> budgets = new ArrayList<>();
        RevocationSource slow =
                new RevocationSource() {
                    @Override
                    public RevocationSource within(Duration budget) {
                        budgets.add(budget);
                        return this;
                    }

                    @Override
                    public byte[] fetchOcsp(
                            X509Certificate cert,
                            X509Certificate issuer,
                            Predicate<byte[]> accept) {
                        return null;
                    }

                    @Override
                    public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept) {
                        return null;
                    }
                };

        Signed result =
                signed(
                        blankPdf(),
                        SignatureProfile.automatic(PadesLevel.B_B, trust.tsaUrl(), 0),
                        trust.sealKeyStore(PASSWORD),
                        pades(slow));

        assertThat(result.level()).isEqualTo(PadesLevel.B_T);
        assertThat(budgets).containsExactly(Duration.ofSeconds(20));
    }

    @Test
    @DisplayName("automatic keeps the signature when collecting evidence fails unexpectedly")
    void automaticSurvivesUnexpectedEvidenceFailure() throws Exception {
        RevocationSource broken =
                new RevocationSource() {
                    @Override
                    public byte[] fetchOcsp(
                            X509Certificate cert,
                            X509Certificate issuer,
                            Predicate<byte[]> accept) {
                        throw new IllegalStateException("malformed extension");
                    }

                    @Override
                    public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept) {
                        return null;
                    }
                };

        Signed result =
                signed(
                        blankPdf(),
                        SignatureProfile.automatic(PadesLevel.B_B, trust.tsaUrl(), 0),
                        trust.sealKeyStore(PASSWORD),
                        pades(broken));

        assertThat(result.level()).isEqualTo(PadesLevel.B_T);
        assertThat(hasSignatureTimestamp(result.pdf())).isTrue();
    }

    @Test
    @DisplayName("the document timestamp tool still accepts a TSA whose certificate is imperfect")
    void timestampToolStaysLenient() throws Exception {
        trust.forgeTimestamps = true;
        byte[] content = {1, 2, 3};

        assertThat(
                        timestampAuthority.timestamp(
                                new ByteArrayInputStream(content), trust.tsaUrl(), false))
                .isNotNull();
        assertThatThrownBy(
                        () ->
                                timestampAuthority.timestamp(
                                        new ByteArrayInputStream(content), trust.tsaUrl(), true))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("invalid timestamp");
    }

    private static int eofCount(byte[] pdf) {
        String text = new String(pdf, java.nio.charset.StandardCharsets.ISO_8859_1);
        int count = 0;
        int index = 0;
        while ((index = text.indexOf("%%EOF", index)) >= 0) {
            count++;
            index += 5;
        }
        return count;
    }
}
