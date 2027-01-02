package stirling.software.SPDF.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.security.KeyStore;
import java.security.cert.X509Certificate;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotation;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;
import org.bouncycastle.cms.CMSProcessableByteArray;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.controller.api.security.CertSignController;
import stirling.software.SPDF.pdf.signature.ExternalSignature;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfSigningService.Appearance;
import stirling.software.common.service.SignatureLogoStore;

/** Real signing through the shared-signing seam: stacking, fields and up-front checks. */
class PdfSigningServiceAppearanceTest {

    private PdfSigningServiceImpl service;
    private KeyStore keystore;

    @BeforeEach
    void setUp() throws Exception {
        CustomPDFDocumentFactory factory = mock(CustomPDFDocumentFactory.class);
        when(factory.load(any(MultipartFile.class)))
                .thenAnswer(inv -> Loader.loadPDF(inv.<MultipartFile>getArgument(0).getBytes()));
        service = new PdfSigningServiceImpl(factory, mock(SignatureLogoStore.class));
        keystore = KeyStore.getInstance("PKCS12");
        try (InputStream in = new ClassPathResource("certs/test-cert.p12").getInputStream()) {
            keystore.load(in, "password".toCharArray());
        }
    }

    @Test
    void signersWithoutAPositionGetSeparateBoxes() throws Exception {
        byte[] once = service.sign(pdf(false), keystore, pin(), stamp(null, 0));
        byte[] twice = service.sign(once, keystore, pin(), stamp(null, 1));

        try (PDDocument doc = Loader.loadPDF(twice)) {
            assertThat(doc.getSignatureDictionaries()).hasSize(2);
            List<PDRectangle> boxes =
                    doc.getPage(0).getAnnotations().stream()
                            .map(PDAnnotation::getRectangle)
                            .toList();
            assertThat(boxes).hasSize(2);
            assertThat(boxes.get(1).getLowerLeftY())
                    .isGreaterThanOrEqualTo(boxes.get(0).getUpperRightY());
        }
    }

    @Test
    void aChosenFieldIsSignedInPlace() throws Exception {
        byte[] signed = service.sign(pdf(true), keystore, pin(), stamp("Buyer", 0));

        try (PDDocument doc = Loader.loadPDF(signed)) {
            PDSignatureField field =
                    (PDSignatureField) doc.getDocumentCatalog().getAcroForm().getField("Buyer");
            assertThat(field.getSignature()).isNotNull();
            assertThat(doc.getPage(0).getAnnotations()).hasSize(1);
        }
    }

    @Test
    void checkAppearanceRefusesWhatSigningWouldRefuse() throws Exception {
        byte[] pdf = pdf(true);
        service.checkAppearance(pdf, stamp("Buyer", 0));

        assertThatThrownBy(() -> service.checkAppearance(pdf, stamp("Missing", 0)))
                .isInstanceOf(IllegalArgumentException.class);
        Appearance badZone = stamp(null, 0).toBuilder().timeZone("Not/AZone").build();
        assertThatThrownBy(() -> service.checkAppearance(pdf, badZone))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aDeviceSignatureIsPreparedWithoutTheKeyAndEmbeddedAfterwards() throws Exception {
        X509Certificate certificate =
                (X509Certificate) keystore.getCertificate(keystore.aliases().nextElement());
        byte[] first = service.sign(pdf(true), keystore, pin(), stamp(null, 0));
        byte[] prepared = service.prepareDeviceSignature(first, certificate, stamp("Buyer", 1));

        byte[] content = ExternalSignature.signedContent(prepared);
        byte[] cms =
                new CertSignController.CreateSignature(keystore, pin())
                        .sign(new java.io.ByteArrayInputStream(content));
        byte[] signed = service.embedDeviceSignature(prepared, cms, certificate);

        assertThat(signed).hasSize(prepared.length);
        assertThat(java.util.Arrays.copyOf(signed, first.length)).isEqualTo(first);
        try (PDDocument doc = Loader.loadPDF(signed)) {
            List<PDSignature> signatures = doc.getSignatureDictionaries();
            assertThat(signatures).hasSize(2);
            for (PDSignature signature : signatures) {
                byte[] covered = signature.getSignedContent(signed);
                CMSSignedData data =
                        new CMSSignedData(
                                new CMSProcessableByteArray(covered),
                                new java.io.ByteArrayInputStream(signature.getContents(signed)));
                assertThat(
                                data.getSignerInfos()
                                        .getSigners()
                                        .iterator()
                                        .next()
                                        .verify(
                                                new JcaSimpleSignerInfoVerifierBuilder()
                                                        .build(certificate)))
                        .isTrue();
            }
            assertThat(
                            ((PDSignatureField)
                                            doc.getDocumentCatalog()
                                                    .getAcroForm()
                                                    .getField("Buyer"))
                                    .getSignature())
                    .isNotNull();
        }
    }

    @Test
    void aDeviceSignatureFromAnotherKeyOrForOtherBytesIsRefused() throws Exception {
        X509Certificate certificate =
                (X509Certificate) keystore.getCertificate(keystore.aliases().nextElement());
        byte[] prepared = service.prepareDeviceSignature(pdf(false), certificate, stamp(null, 0));
        byte[] wrongBytes =
                new CertSignController.CreateSignature(keystore, pin())
                        .sign(new java.io.ByteArrayInputStream(new byte[] {1, 2, 3}));

        assertThatThrownBy(() -> service.embedDeviceSignature(prepared, wrongBytes, certificate))
                .isInstanceOf(IllegalArgumentException.class);
        byte[] cms =
                new CertSignController.CreateSignature(keystore, pin())
                        .sign(
                                new java.io.ByteArrayInputStream(
                                        ExternalSignature.signedContent(prepared)));
        byte[] signed = service.embedDeviceSignature(prepared, cms, certificate);
        assertThatThrownBy(() -> service.embedDeviceSignature(signed, cms, certificate))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aByteRangeOutsideTheFileIsRefusedBeforeItIsRead() throws Exception {
        for (int[] range :
                List.of(
                        new int[] {0, Integer.MAX_VALUE, 0, 0},
                        new int[] {0, Integer.MAX_VALUE, Integer.MAX_VALUE, 1},
                        new int[] {-1, 1, 5, 1},
                        new int[] {0, 5, 6, 900_000})) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (PDDocument doc = new PDDocument()) {
                doc.addPage(new PDPage());
                PDAcroForm form = new PDAcroForm(doc);
                doc.getDocumentCatalog().setAcroForm(form);
                PDSignatureField field = new PDSignatureField(form);
                PDSignature signature = new PDSignature();
                signature.setByteRange(range);
                field.setValue(signature);
                form.setFields(List.of(field));
                doc.save(out);
            }
            assertThatThrownBy(() -> ExternalSignature.signedContent(out.toByteArray()))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void aDeviceSignatureNamingAnotherCertificateForTheSameKeyIsRefused() throws Exception {
        String alias = keystore.aliases().nextElement();
        X509Certificate certificate = (X509Certificate) keystore.getCertificate(alias);
        java.security.PrivateKey key = (java.security.PrivateKey) keystore.getKey(alias, pin());
        org.bouncycastle.operator.ContentSigner signer =
                new org.bouncycastle.operator.jcajce.JcaContentSignerBuilder("SHA256withRSA")
                        .build(key);
        X509Certificate impostor =
                new org.bouncycastle.cert.jcajce.JcaX509CertificateConverter()
                        .getCertificate(
                                new org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder(
                                                new javax.security.auth.x500.X500Principal(
                                                        "CN=Someone Else"),
                                                java.math.BigInteger.valueOf(42),
                                                certificate.getNotBefore(),
                                                certificate.getNotAfter(),
                                                new javax.security.auth.x500.X500Principal(
                                                        "CN=Someone Else"),
                                                certificate.getPublicKey())
                                        .build(signer));
        byte[] prepared = service.prepareDeviceSignature(pdf(false), certificate, stamp(null, 0));
        org.bouncycastle.cms.CMSSignedDataGenerator generator =
                new org.bouncycastle.cms.CMSSignedDataGenerator();
        generator.addSignerInfoGenerator(
                new org.bouncycastle.cms.jcajce.JcaSignerInfoGeneratorBuilder(
                                new org.bouncycastle.operator.jcajce
                                                .JcaDigestCalculatorProviderBuilder()
                                        .build())
                        .build(signer, impostor));
        generator.addCertificate(
                new org.bouncycastle.cert.jcajce.JcaX509CertificateHolder(impostor));
        byte[] cms =
                generator
                        .generate(
                                new CMSProcessableByteArray(
                                        ExternalSignature.signedContent(prepared)),
                                false)
                        .getEncoded();

        assertThatThrownBy(() -> service.embedDeviceSignature(prepared, cms, certificate))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static char[] pin() {
        return "password".toCharArray();
    }

    private static Appearance stamp(String fieldName, int slot) {
        return Appearance.builder()
                .showSignature(true)
                .pageIndex(0)
                .fieldName(fieldName)
                .defaultSlot(slot)
                .name("Signer")
                .reason("Approval")
                .stampGraphic("NAME")
                .showCertificateDetails(true)
                .timeZone("Europe/London")
                .build();
    }

    private static byte[] pdf(boolean withField) throws Exception {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.LETTER);
            doc.addPage(page);
            if (withField) {
                PDAcroForm form = new PDAcroForm(doc);
                doc.getDocumentCatalog().setAcroForm(form);
                PDSignatureField field = new PDSignatureField(form);
                field.setPartialName("Buyer");
                PDAnnotationWidget widget = field.getWidgets().getFirst();
                widget.setRectangle(new PDRectangle(72, 100, 220, 60));
                widget.setPage(page);
                page.getAnnotations().add(widget);
                form.getFields().add(field);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        }
    }
}
