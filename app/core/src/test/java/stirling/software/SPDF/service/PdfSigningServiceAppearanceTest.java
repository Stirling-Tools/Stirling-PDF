package stirling.software.SPDF.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotation;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ClassPathResource;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfSigningService.Appearance;
import stirling.software.common.service.SignatureLogoStore;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/** Real signing through the shared-signing seam: stacking, fields and up-front checks. */
class PdfSigningServiceAppearanceTest {

    @TempDir Path tempDir;

    private PdfSigningServiceImpl service;
    private KeyStore keystore;

    @BeforeEach
    void setUp() throws Exception {
        CustomPDFDocumentFactory factory = mock(CustomPDFDocumentFactory.class);
        when(factory.load(any(MultipartFile.class)))
                .thenAnswer(inv -> Loader.loadPDF(inv.<MultipartFile>getArgument(0).getBytes()));
        PadesSignatureService pades = mock(PadesSignatureService.class);
        when(pades.resolve(any())).thenAnswer(inv -> inv.getArgument(0));
        doAnswer(
                        inv -> {
                            Files.copy(inv.<Path>getArgument(0), inv.<OutputStream>getArgument(1));
                            return PadesLevel.B_B;
                        })
                .when(pades)
                .extend(any(), any(), any(), any());
        TempFileManager tempFiles = mock(TempFileManager.class);
        when(tempFiles.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            Path file = Files.createTempFile(tempDir, "signed", ".pdf");
                            TempFile temp = mock(TempFile.class);
                            when(temp.getPath()).thenReturn(file);
                            return temp;
                        });
        service =
                new PdfSigningServiceImpl(
                        factory, mock(SignatureLogoStore.class), pades, tempFiles);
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
