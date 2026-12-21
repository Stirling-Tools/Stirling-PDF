package stirling.software.SPDF.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ClassPathResource;
import org.springframework.web.multipart.MultipartFile;

import stirling.software.SPDF.controller.api.security.CertSignController;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.SignatureLogoStore;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.signing.SignatureProfile;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

class PdfSigningServiceImplTest {

    @TempDir Path tempDir;

    private static KeyStore realKeystore() throws Exception {
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (InputStream is = new ClassPathResource("certs/test-cert.p12").getInputStream()) {
            ks.load(is, "password".toCharArray());
        }
        return ks;
    }

    private static byte[] blankPdf() throws Exception {
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        }
    }

    private PdfSigningServiceImpl service(PadesSignatureService pades) throws Exception {
        CustomPDFDocumentFactory factory = mock(CustomPDFDocumentFactory.class);
        when(factory.load(any(MultipartFile.class)))
                .thenAnswer(inv -> Loader.loadPDF(((MultipartFile) inv.getArgument(0)).getBytes()));
        TempFileManager tempFiles = mock(TempFileManager.class);
        when(tempFiles.createManagedTempFile(anyString()))
                .thenAnswer(
                        inv -> {
                            Path file = Files.createTempFile(tempDir, "signed", ".pdf");
                            TempFile temp = mock(TempFile.class);
                            when(temp.getPath()).thenReturn(file);
                            when(temp.getFile()).thenReturn(file.toFile());
                            return temp;
                        });
        return new PdfSigningServiceImpl(factory, mock(SignatureLogoStore.class), pades, tempFiles);
    }

    private static PadesSignatureService passThroughPades() throws Exception {
        PadesSignatureService pades = mock(PadesSignatureService.class);
        when(pades.resolve(any())).thenAnswer(inv -> inv.getArgument(0));
        doAnswer(
                        inv -> {
                            Files.copy(inv.<Path>getArgument(0), inv.<OutputStream>getArgument(1));
                            return PadesLevel.B_B;
                        })
                .when(pades)
                .extend(any(), any(), any(), any());
        return pades;
    }

    @Test
    @DisplayName("signs as PAdES B-B with the signer's name, location and reason")
    void signsBaseline() throws Exception {
        PadesSignatureService pades = passThroughPades();

        byte[] signed =
                service(pades)
                        .signWithKeystore(
                                blankPdf(),
                                realKeystore(),
                                "password".toCharArray(),
                                false,
                                null,
                                "Alice",
                                "London",
                                "approval",
                                false);

        try (PDDocument doc = Loader.loadPDF(signed)) {
            PDSignature signature = doc.getLastSignatureDictionary();
            assertThat(signature.getSubFilter()).isEqualTo("ETSI.CAdES.detached");
            assertThat(signature.getName()).isEqualTo("Alice");
            assertThat(signature.getLocation()).isEqualTo("London");
            assertThat(signature.getReason()).isEqualTo("approval");
        }
        verify(pades).resolve(SignatureProfile.BASELINE);
    }

    @Test
    @DisplayName("resolves, applies and extends the requested profile")
    void appliesProfile() throws Exception {
        PadesSignatureService pades = passThroughPades();
        SignatureProfile profile = SignatureProfile.strict(PadesLevel.B_LT, null, 0);

        service(pades)
                .signWithKeystore(
                        blankPdf(),
                        realKeystore(),
                        "password".toCharArray(),
                        false,
                        null,
                        "Alice",
                        "London",
                        "approval",
                        false,
                        profile);

        verify(pades).resolve(profile);
        verify(pades).configure(any(CertSignController.CreateSignature.class), eq(profile));
        verify(pades).extend(any(), any(), eq(profile), any());
    }
}
