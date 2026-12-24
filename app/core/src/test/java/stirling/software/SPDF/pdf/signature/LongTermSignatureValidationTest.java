package stirling.software.SPDF.pdf.signature;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationText;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.controller.api.security.CertSignController;
import stirling.software.SPDF.controller.api.security.ValidateSignatureController;
import stirling.software.SPDF.model.api.security.EmbeddedRevocationEvidence;
import stirling.software.SPDF.model.api.security.SignatureValidationRequest;
import stirling.software.SPDF.model.api.security.SignatureValidationResult;
import stirling.software.SPDF.service.CertificateValidationService;
import stirling.software.SPDF.service.PadesSignatureService;
import stirling.software.SPDF.service.TimestampAuthorityService;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.signing.SignatureProfile;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

class LongTermSignatureValidationTest {

    private static final char[] PASSWORD = "changeit".toCharArray();

    @TempDir static Path tempDir;

    private static TestTrustServices trust;
    private static CustomPDFDocumentFactory factory;
    private static PadesSignatureService pades;
    private static ValidateSignatureController validator;

    @BeforeAll
    static void setUp() throws Exception {
        trust = new TestTrustServices();
        factory = mock(CustomPDFDocumentFactory.class);
        when(factory.load(any(MultipartFile.class)))
                .thenAnswer(inv -> Loader.loadPDF(((MultipartFile) inv.getArgument(0)).getBytes()));
        when(factory.load(any(InputStream.class)))
                .thenAnswer(
                        inv -> Loader.loadPDF(((InputStream) inv.getArgument(0)).readAllBytes()));
        TempFileManager tempFiles = mock(TempFileManager.class);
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
        pades =
                new PadesSignatureService(
                        new TimestampAuthorityService(properties),
                        new HttpRevocationSource(url -> true),
                        tempFiles);
        validator =
                new ValidateSignatureController(
                        factory,
                        new CertificateValidationService(null, new ApplicationProperties()));
    }

    @AfterAll
    static void tearDown() {
        trust.close();
    }

    @Test
    @DisplayName("B-B: no timestamp, no DSS, so nothing validates offline")
    void reportsBaseline() throws Exception {
        SignatureValidationResult result =
                only(validate(sign(blankPdf(), SignatureProfile.BASELINE)));

        assertThat(result.getPadesLevel()).isEqualTo("B-B");
        assertThat(result.isDssPresent()).isFalse();
        assertThat(result.isOfflineEvidenceComplete()).isFalse();
        assertThat(result.getOfflineEvidence())
                .extracting(EmbeddedRevocationEvidence::role, EmbeddedRevocationEvidence::status)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("signer", "missing"),
                        org.assertj.core.groups.Tuple.tuple("ca", "missing"),
                        org.assertj.core.groups.Tuple.tuple("ca", "self-signed"));
        assertThat(result.isCertifying()).isFalse();
        assertThat(result.getCertificationLevel()).isNull();
        assertThat(result.getTimestampAuthority()).isNull();
        assertThat(result.getTimestampTime()).isNull();
    }

    @Test
    @DisplayName("B-T: a signature timestamp, but no embedded revocation data")
    void reportsTimestamped() throws Exception {
        SignatureValidationResult result = only(validate(sign(blankPdf(), level(PadesLevel.B_T))));

        assertThat(result.getPadesLevel()).isEqualTo("B-T");
        assertThat(result.getTimestampAuthority()).isEqualTo("Test Timestamp Authority");
        assertThat(java.time.Instant.parse(result.getTimestampTime()))
                .isBetween(
                        java.time.Instant.now().minusSeconds(300),
                        java.time.Instant.now().plusSeconds(60));
        assertThat(result.isDssPresent()).isFalse();
        assertThat(result.isOfflineEvidenceComplete()).isFalse();
        assertThat(result.getOfflineEvidence())
                .extracting(EmbeddedRevocationEvidence::role)
                .contains("timestamp");
    }

    @Test
    @DisplayName("B-LT: OCSP evidence for every certificate of the signer and the TSA")
    void reportsLongTerm() throws Exception {
        SignatureValidationResult result = only(validate(sign(blankPdf(), level(PadesLevel.B_LT))));

        assertThat(result.getPadesLevel()).isEqualTo("B-LT");
        assertThat(result.isCoversEntireDocument())
                .as("the DSS revision after the signature is not unsigned content")
                .isTrue();
        assertThat(result.isDssPresent()).isTrue();
        assertThat(result.isOfflineEvidenceComplete()).isTrue();
        assertThat(result.getOfflineEvidence())
                .extracting(EmbeddedRevocationEvidence::role, EmbeddedRevocationEvidence::status)
                .containsExactlyInAnyOrder(
                        org.assertj.core.groups.Tuple.tuple("signer", "ocsp"),
                        org.assertj.core.groups.Tuple.tuple("timestamp", "ocsp"),
                        org.assertj.core.groups.Tuple.tuple("ca", "ocsp"),
                        org.assertj.core.groups.Tuple.tuple("ca", "self-signed"));
    }

    @Test
    @DisplayName("B-LTA: the archive timestamp covers the DSS")
    void reportsArchived() throws Exception {
        List<SignatureValidationResult> results =
                validate(sign(blankPdf(), level(PadesLevel.B_LTA)));

        assertThat(results).hasSize(2);
        SignatureValidationResult approval = results.get(0);
        assertThat(approval.getPadesLevel()).isEqualTo("B-LTA");
        assertThat(approval.isOfflineEvidenceComplete()).isTrue();
        SignatureValidationResult archive = results.get(1);
        assertThat(archive.getValidationTimeSource()).isEqualTo("document-timestamp");
        assertThat(archive.getPadesLevel()).isNull();
        assertThat(archive.getTimestampAuthority()).isEqualTo("Test Timestamp Authority");
        assertThat(archive.getTimestampTime()).isNotNull();
    }

    @Test
    @DisplayName("evidence moved out of the DSS no longer counts")
    void evidenceMustBeInTheFile() throws Exception {
        byte[] signed = sign(blankPdf(), level(PadesLevel.B_LT));
        byte[] stripped;
        try (PDDocument doc = Loader.loadPDF(signed)) {
            var dss =
                    doc.getDocumentCatalog()
                            .getCOSObject()
                            .getCOSDictionary(COSName.getPDFName("DSS"));
            dss.setItem(COSName.getPDFName("OCSPs"), new COSArray());
            dss.removeItem(COSName.getPDFName("VRI"));
            dss.setNeedToBeUpdated(true);
            doc.getDocumentCatalog().getCOSObject().setNeedToBeUpdated(true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.saveIncremental(out);
            stripped = out.toByteArray();
        }

        SignatureValidationResult result = only(validate(stripped));

        assertThat(result.getPadesLevel()).isEqualTo("B-T");
        assertThat(result.isCoversEntireDocument()).isTrue();
        assertThat(result.isDssPresent()).isTrue();
        assertThat(result.isOfflineEvidenceComplete()).isFalse();
    }

    @Test
    @DisplayName("an uncertified signature reports no certification")
    void approvalIsNotCertification() throws Exception {
        SignatureValidationResult result = only(validate(sign(blankPdf(), level(PadesLevel.B_T))));

        assertThat(result.isCertifying()).isFalse();
        assertThat(result.getCertificationViolations()).isEmpty();
    }

    @Test
    @DisplayName("a certified document with no later revision is intact")
    void certifiedUntouched() throws Exception {
        SignatureValidationResult result = only(validate(certify(blankPdf(), 2)));

        assertThat(result.isCertifying()).isTrue();
        assertThat(result.getCertificationLevel()).isEqualTo(2);
        assertThat(result.getCertificationViolations()).isEmpty();
    }

    @Test
    @DisplayName("P=1: the DSS and archive timestamp are allowed")
    void noChangesAllowsArchiveData() throws Exception {
        byte[] signed =
                sign(blankPdf(), SignatureProfile.strict(PadesLevel.B_LTA, trust.tsaUrl(), 1));

        SignatureValidationResult certifying = validate(signed).get(0);

        assertThat(certifying.isCertifying()).isTrue();
        assertThat(certifying.getCertificationLevel()).isEqualTo(1);
        assertThat(certifying.getCertificationViolations()).isEmpty();
        assertThat(certifying.getPadesLevel()).isEqualTo("B-LTA");
    }

    @Test
    @DisplayName("P=1: a later approval signature breaks the certification")
    void noChangesRefusesSignature() throws Exception {
        byte[] twice = sign(certify(blankPdf(), 1), SignatureProfile.BASELINE);

        SignatureValidationResult certifying = certifying(validate(twice));

        assertThat(certifying.getCertificationViolations())
                .containsExactly(CertificationInspector.SIGNATURES);
    }

    @Test
    @DisplayName("P=2: a later approval signature stays within the certification")
    void formFillingAllowsSignature() throws Exception {
        byte[] twice = sign(certify(blankPdf(), 2), level(PadesLevel.B_LT));

        List<SignatureValidationResult> results = validate(twice);

        assertThat(certifying(results).getCertificationViolations()).isEmpty();
        assertThat(results).filteredOn(r -> !r.isCertifying()).hasSize(1);
    }

    @Test
    @DisplayName("P=2: filling a form field is allowed")
    void formFillingAllowsFilling() throws Exception {
        byte[] filled = fillField(certify(formPdf(), 2));

        assertThat(certifying(validate(filled)).getCertificationViolations()).isEmpty();
    }

    @Test
    @DisplayName("P=1: filling a form field breaks the certification")
    void noChangesRefusesFilling() throws Exception {
        byte[] filled = fillField(certify(formPdf(), 1));

        assertThat(certifying(validate(filled)).getCertificationViolations())
                .containsExactly(CertificationInspector.FORM_FIELDS);
    }

    @Test
    @DisplayName("P=2: adding a comment breaks the certification")
    void formFillingRefusesComment() throws Exception {
        byte[] commented = addComment(certify(blankPdf(), 2));

        assertThat(certifying(validate(commented)).getCertificationViolations())
                .containsExactly(CertificationInspector.ANNOTATIONS);
    }

    @Test
    @DisplayName("P=3: adding a comment is allowed")
    void annotationsAllowComment() throws Exception {
        byte[] commented = addComment(certify(blankPdf(), 3));

        assertThat(certifying(validate(commented)).getCertificationViolations()).isEmpty();
    }

    @Test
    @DisplayName("P=3: changing what a page draws breaks the certification")
    void annotationsRefusePageContent() throws Exception {
        byte[] drawn = drawOnPage(certify(blankPdf(), 3));

        SignatureValidationResult certifying = certifying(validate(drawn));

        assertThat(certifying.getCertificationViolations())
                .containsExactly(CertificationInspector.PAGE_CONTENT);
        assertThat(certifying.isCoversEntireDocument()).isFalse();
    }

    @Test
    @DisplayName("a comment added after a B-LT signature is still unsigned content")
    void contentAfterTheDssIsUnsigned() throws Exception {
        SignatureValidationResult result =
                only(validate(addComment(sign(blankPdf(), level(PadesLevel.B_LT)))));

        assertThat(result.isCoversEntireDocument()).isFalse();
    }

    @Test
    @DisplayName("P=2: adding a page breaks the certification")
    void formFillingRefusesNewPage() throws Exception {
        byte[] longer;
        try (PDDocument doc = Loader.loadPDF(certify(blankPdf(), 2))) {
            doc.addPage(new PDPage());
            doc.getPages().getCOSObject().setNeedToBeUpdated(true);
            longer = saveIncremental(doc);
        }

        assertThat(certifying(validate(longer)).getCertificationViolations())
                .contains(CertificationInspector.PAGES);
    }

    @Test
    @DisplayName("P=1: declaring the DSS extension in the catalog is allowed")
    void noChangesAllowsExtensionDeclaration() throws Exception {
        byte[] declared;
        try (PDDocument doc =
                Loader.loadPDF(
                        sign(
                                blankPdf(),
                                SignatureProfile.strict(PadesLevel.B_LT, trust.tsaUrl(), 1)))) {
            COSDictionary esic = new COSDictionary();
            esic.setName(COSName.getPDFName("BaseVersion"), "1.7");
            esic.setInt(COSName.getPDFName("ExtensionLevel"), 5);
            COSDictionary extensions = new COSDictionary();
            extensions.setItem(COSName.getPDFName("ESIC"), esic);
            COSDictionary catalog = doc.getDocumentCatalog().getCOSObject();
            catalog.setItem(COSName.getPDFName("Extensions"), extensions);
            catalog.setNeedToBeUpdated(true);
            declared = saveIncremental(doc);
        }

        SignatureValidationResult certifying = certifying(validate(declared));

        assertThat(certifying.getCertificationViolations()).isEmpty();
        assertThat(certifying.isCoversEntireDocument()).isTrue();
    }

    @Test
    @DisplayName("P=1: a later revision cannot raise the certification level")
    void laterRevisionCannotRaiseLevel() throws Exception {
        byte[] raised;
        try (PDDocument doc = Loader.loadPDF(certify(blankPdf(), 1))) {
            COSArray references =
                    doc.getLastSignatureDictionary()
                            .getCOSObject()
                            .getCOSArray(COSName.getPDFName("Reference"));
            COSDictionary reference = (COSDictionary) references.getObject(0);
            COSDictionary params =
                    reference.getCOSDictionary(COSName.getPDFName("TransformParams"));
            params.setInt(COSName.P, 3);
            reference.setNeedToBeUpdated(true);
            params.setNeedToBeUpdated(true);
            raised = saveIncremental(doc);
        }

        SignatureValidationResult certifying = certifying(validate(addComment(raised)));

        assertThat(certifying.getCertificationLevel()).isEqualTo(1);
        assertThat(certifying.getCertificationViolations())
                .contains(CertificationInspector.ANNOTATIONS);
    }

    @Test
    @DisplayName("P=1: a later revision cannot hide the certification")
    void laterRevisionCannotHideCertification() throws Exception {
        byte[] hidden;
        try (PDDocument doc = Loader.loadPDF(certify(blankPdf(), 1))) {
            COSDictionary catalog = doc.getDocumentCatalog().getCOSObject();
            catalog.removeItem(COSName.PERMS);
            catalog.setNeedToBeUpdated(true);
            hidden = saveIncremental(doc);
        }

        SignatureValidationResult certifying = certifying(validate(addComment(hidden)));

        assertThat(certifying.getCertificationLevel()).isEqualTo(1);
        assertThat(certifying.getCertificationViolations())
                .contains(CertificationInspector.ANNOTATIONS);
    }

    @Test
    @DisplayName("P=2: rotating every page from the page tree root breaks the certification")
    void formFillingRefusesInheritedRotation() throws Exception {
        byte[] rotated;
        try (PDDocument doc = Loader.loadPDF(certify(blankPdf(), 2))) {
            doc.getPages().getCOSObject().setInt(COSName.ROTATE, 90);
            doc.getPages().getCOSObject().setNeedToBeUpdated(true);
            rotated = saveIncremental(doc);
        }

        SignatureValidationResult certifying = certifying(validate(rotated));

        assertThat(certifying.getCertificationViolations())
                .containsExactly(CertificationInspector.PAGE_CONTENT);
        assertThat(certifying.isCoversEntireDocument()).isFalse();
    }

    @Test
    @DisplayName("B-LT: a long outline does not stop the revisions being compared")
    void longOutlineIsCompared() throws Exception {
        byte[] outlined;
        try (PDDocument doc = Loader.loadPDF(blankPdf())) {
            PDDocumentOutline outline = new PDDocumentOutline();
            doc.getDocumentCatalog().setDocumentOutline(outline);
            for (int i = 0; i < 20_000; i++) {
                PDOutlineItem item = new PDOutlineItem();
                item.setTitle("Item " + i);
                outline.addLast(item);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            outlined = out.toByteArray();
        }

        SignatureValidationResult result = only(validate(sign(outlined, level(PadesLevel.B_LT))));

        assertThat(result.getPadesLevel()).isEqualTo("B-LT");
        assertThat(result.isCoversEntireDocument()).isTrue();
    }

    private static SignatureProfile level(PadesLevel level) {
        return SignatureProfile.strict(level, trust.tsaUrl(), 0);
    }

    private static byte[] certify(byte[] pdf, int permissions) throws Exception {
        return sign(pdf, SignatureProfile.strict(PadesLevel.B_B, null, permissions));
    }

    private static byte[] sign(byte[] pdf, SignatureProfile requested) throws Exception {
        SignatureProfile profile = pades.resolve(requested);
        CertSignController.CreateSignature signer =
                new CertSignController.CreateSignature(trust.sealKeyStore(PASSWORD), PASSWORD);
        PadesSignatureService.Attempt attempt = pades.configure(signer, profile);
        Path signatureOnly = Files.createTempFile(tempDir, "signed", ".pdf");
        try (OutputStream out = Files.newOutputStream(signatureOnly)) {
            CertSignController.sign(
                    factory,
                    new MockMultipartFile("file", "in.pdf", "application/pdf", pdf),
                    out,
                    signer,
                    false,
                    null,
                    null,
                    null,
                    "Stirling",
                    "Online",
                    "Approved",
                    false,
                    profile);
        }
        ByteArrayOutputStream extended = new ByteArrayOutputStream();
        pades.extend(signatureOnly, extended, profile, attempt);
        return extended.toByteArray();
    }

    private static List<SignatureValidationResult> validate(byte[] pdf) throws Exception {
        SignatureValidationRequest request = new SignatureValidationRequest();
        request.setFileInput(new MockMultipartFile("file", "in.pdf", "application/pdf", pdf));
        return validator.validateSignature(request).getBody();
    }

    private static SignatureValidationResult only(List<SignatureValidationResult> results) {
        assertThat(results).hasSize(1);
        return results.get(0);
    }

    private static SignatureValidationResult certifying(List<SignatureValidationResult> results) {
        List<SignatureValidationResult> certifying =
                results.stream().filter(SignatureValidationResult::isCertifying).toList();
        assertThat(certifying).hasSize(1);
        return certifying.get(0);
    }

    private static byte[] blankPdf() throws Exception {
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        }
    }

    private static byte[] formPdf() throws Exception {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage();
            doc.addPage(page);
            PDAcroForm form = new PDAcroForm(doc);
            doc.getDocumentCatalog().setAcroForm(form);
            PDResources resources = new PDResources();
            resources.put(
                    COSName.getPDFName("Helv"),
                    new PDType1Font(Standard14Fonts.FontName.HELVETICA));
            form.setDefaultResources(resources);
            form.setDefaultAppearance("/Helv 12 Tf 0 g");
            PDTextField field = new PDTextField(form);
            field.setPartialName("name");
            PDAnnotationWidget widget = field.getWidgets().get(0);
            widget.setRectangle(new PDRectangle(50, 700, 200, 20));
            widget.setPage(page);
            page.getAnnotations().add(widget);
            form.getFields().add(field);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        }
    }

    private static byte[] fillField(byte[] pdf) throws Exception {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            PDTextField field =
                    (PDTextField) doc.getDocumentCatalog().getAcroForm().getField("name");
            field.setValue("Filled in later");
            field.getCOSObject().setNeedToBeUpdated(true);
            for (PDAnnotationWidget widget : field.getWidgets()) {
                widget.getCOSObject().setNeedToBeUpdated(true);
                widget.getAppearance().getCOSObject().setNeedToBeUpdated(true);
            }
            return saveIncremental(doc);
        }
    }

    private static byte[] addComment(byte[] pdf) throws Exception {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            PDPage page = doc.getPage(0);
            PDAnnotationText note = new PDAnnotationText();
            note.setRectangle(new PDRectangle(100, 100, 20, 20));
            note.setContents("Reviewed");
            page.getAnnotations().add(note);
            page.getCOSObject().setNeedToBeUpdated(true);
            COSArray annots = page.getCOSObject().getCOSArray(COSName.ANNOTS);
            annots.setNeedToBeUpdated(true);
            return saveIncremental(doc);
        }
    }

    private static byte[] drawOnPage(byte[] pdf) throws Exception {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            PDPage page = doc.getPage(0);
            COSStream stream = doc.getDocument().createCOSStream();
            try (OutputStream out = stream.createOutputStream()) {
                out.write("0 0 1 rg 10 10 100 100 re f".getBytes(StandardCharsets.US_ASCII));
            }
            page.getCOSObject().setItem(COSName.CONTENTS, stream);
            page.getCOSObject().setNeedToBeUpdated(true);
            return saveIncremental(doc);
        }
    }

    private static byte[] saveIncremental(PDDocument doc) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        doc.saveIncremental(out);
        return out.toByteArray();
    }
}
