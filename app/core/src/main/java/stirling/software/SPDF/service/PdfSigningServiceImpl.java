package stirling.software.SPDF.service;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.security.KeyStore;

import org.springframework.stereotype.Service;

import stirling.software.SPDF.controller.api.security.CertSignController;
import stirling.software.SPDF.pdf.signature.StampStyle;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfSigningService;
import stirling.software.common.service.SignatureLogoStore;
import stirling.software.common.signing.SignatureProfile;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/** Core implementation of {@link PdfSigningService} backed by {@link CertSignController}. */
@Service
public class PdfSigningServiceImpl implements PdfSigningService {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final SignatureLogoStore signatureLogoStore;
    private final PadesSignatureService padesSignatureService;
    private final TempFileManager tempFileManager;

    public PdfSigningServiceImpl(
            CustomPDFDocumentFactory pdfDocumentFactory,
            SignatureLogoStore signatureLogoStore,
            PadesSignatureService padesSignatureService,
            TempFileManager tempFileManager) {
        this.pdfDocumentFactory = pdfDocumentFactory;
        this.signatureLogoStore = signatureLogoStore;
        this.padesSignatureService = padesSignatureService;
        this.tempFileManager = tempFileManager;
    }

    @Override
    public byte[] signWithKeystore(
            byte[] pdfBytes,
            KeyStore keystore,
            char[] password,
            boolean showSignature,
            Integer pageNumber,
            String name,
            String location,
            String reason,
            boolean showLogo)
            throws Exception {
        return signWithKeystore(
                pdfBytes,
                keystore,
                password,
                showSignature,
                pageNumber,
                name,
                location,
                reason,
                showLogo,
                SignatureProfile.BASELINE);
    }

    @Override
    public byte[] signWithKeystore(
            byte[] pdfBytes,
            KeyStore keystore,
            char[] password,
            boolean showSignature,
            Integer pageNumber,
            String name,
            String location,
            String reason,
            boolean showLogo,
            SignatureProfile profile)
            throws Exception {
        SignatureProfile resolved = padesSignatureService.resolve(profile);

        CertSignController.CreateSignature createSignature =
                new CertSignController.CreateSignature(keystore, password);
        createSignature.setStampStyle(
                StampStyle.defaults(
                        showSignature && showLogo ? signatureLogoStore.effective() : null));
        PadesSignatureService.Attempt attempt =
                padesSignatureService.configure(createSignature, resolved);

        ByteArrayMultipartFile inputFile =
                new ByteArrayMultipartFile(pdfBytes, "document.pdf", "application/pdf");

        try (TempFile signatureOnly = tempFileManager.createManagedTempFile(".pdf")) {
            try (OutputStream out = Files.newOutputStream(signatureOnly.getPath())) {
                CertSignController.sign(
                        pdfDocumentFactory,
                        inputFile,
                        out,
                        createSignature,
                        showSignature,
                        pageNumber,
                        null,
                        null,
                        name,
                        location,
                        reason,
                        showLogo,
                        resolved);
            }
            ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
            padesSignatureService.extend(signatureOnly.getPath(), outputStream, resolved, attempt);
            return outputStream.toByteArray();
        }
    }

    /** Minimal MultipartFile wrapper for passing raw PDF bytes to CertSignController.sign(). */
    private static class ByteArrayMultipartFile
            implements org.springframework.web.multipart.MultipartFile {
        private final byte[] content;
        private final String filename;
        private final String contentType;

        ByteArrayMultipartFile(byte[] content, String filename, String contentType) {
            this.content = content;
            this.filename = filename;
            this.contentType = contentType;
        }

        @Override
        public String getName() {
            return "file";
        }

        @Override
        public String getOriginalFilename() {
            return filename;
        }

        @Override
        public String getContentType() {
            return contentType;
        }

        @Override
        public boolean isEmpty() {
            return content == null || content.length == 0;
        }

        @Override
        public long getSize() {
            return content == null ? 0 : content.length;
        }

        @Override
        public byte[] getBytes() {
            return content;
        }

        @Override
        public java.io.InputStream getInputStream() {
            return new ByteArrayInputStream(content);
        }

        @Override
        public void transferTo(java.io.File dest) throws java.io.IOException {
            java.nio.file.Files.write(dest.toPath(), content);
        }
    }
}
