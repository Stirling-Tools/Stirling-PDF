package stirling.software.SPDF.service;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.security.KeyStore;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.stereotype.Service;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.controller.api.security.CertSignController;
import stirling.software.SPDF.pdf.signature.SignatureStampPlacement;
import stirling.software.SPDF.pdf.signature.StampStyle;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfSigningService;
import stirling.software.common.service.SignatureLogoStore;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.signing.SignatureProfile;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;

/** Core implementation of {@link PdfSigningService} backed by {@link CertSignController}. */
@Slf4j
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
    public byte[] sign(
            byte[] pdfBytes,
            KeyStore keystore,
            char[] password,
            Appearance appearance,
            SignatureProfile profile)
            throws Exception {
        SignatureProfile resolved = padesSignatureService.resolve(profile);
        CertSignController.CreateSignature createSignature =
                new CertSignController.CreateSignature(keystore, password);
        PadesSignatureService.Attempt attempt =
                padesSignatureService.configure(createSignature, resolved);
        if (!PadesSignatureService.needsExtension(resolved)) {
            ByteArrayOutputStream signed = new ByteArrayOutputStream();
            sign(pdfBytes, signed, createSignature, appearance, resolved);
            return signed.toByteArray();
        }
        try (TempFile signatureOnly = tempFileManager.createManagedTempFile(".pdf")) {
            try (OutputStream out = Files.newOutputStream(signatureOnly.getPath())) {
                sign(pdfBytes, out, createSignature, appearance, resolved);
            }
            ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
            PadesLevel achieved =
                    padesSignatureService.extend(
                            signatureOnly.getPath(), outputStream, resolved, attempt);
            if (achieved != resolved.level()) {
                log.warn("Signed at {} instead of {}", achieved.label(), resolved.level().label());
            }
            return outputStream.toByteArray();
        }
    }

    private void sign(
            byte[] pdfBytes,
            OutputStream out,
            CertSignController.CreateSignature createSignature,
            Appearance appearance,
            SignatureProfile profile)
            throws IOException {
        CertSignController.sign(
                pdfDocumentFactory,
                new ByteArrayMultipartFile(pdfBytes, "document.pdf", "application/pdf"),
                out,
                createSignature,
                appearance,
                signatureLogoStore,
                profile);
    }

    @Override
    public void checkAppearance(byte[] pdfBytes, Appearance appearance) throws Exception {
        StampStyle.from(appearance, null);
        if (!appearance.showSignature()) {
            SignatureStampPlacement.boxOf(appearance);
            return;
        }
        try (PDDocument doc =
                pdfDocumentFactory.load(
                        new ByteArrayMultipartFile(pdfBytes, "document.pdf", "application/pdf"))) {
            SignatureStampPlacement.resolve(doc, appearance);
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
