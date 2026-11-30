package stirling.software.SPDF.service;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.security.KeyStore;
import java.security.cert.X509Certificate;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.stereotype.Service;

import stirling.software.SPDF.controller.api.security.CertSignController;
import stirling.software.SPDF.pdf.signature.ExternalSignature;
import stirling.software.SPDF.pdf.signature.SignatureStampPlacement;
import stirling.software.SPDF.pdf.signature.StampStyle;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfSigningService;
import stirling.software.common.service.SignatureLogoStore;

/** Core implementation of {@link PdfSigningService} backed by {@link CertSignController}. */
@Service
public class PdfSigningServiceImpl implements PdfSigningService {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final SignatureLogoStore signatureLogoStore;

    public PdfSigningServiceImpl(
            CustomPDFDocumentFactory pdfDocumentFactory, SignatureLogoStore signatureLogoStore) {
        this.pdfDocumentFactory = pdfDocumentFactory;
        this.signatureLogoStore = signatureLogoStore;
    }

    @Override
    public byte[] sign(byte[] pdfBytes, KeyStore keystore, char[] password, Appearance appearance)
            throws Exception {
        CertSignController.CreateSignature createSignature =
                new CertSignController.CreateSignature(keystore, password);
        ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
        CertSignController.sign(
                pdfDocumentFactory,
                new ByteArrayMultipartFile(pdfBytes, "document.pdf", "application/pdf"),
                outputStream,
                createSignature,
                appearance,
                signatureLogoStore);
        return outputStream.toByteArray();
    }

    @Override
    public byte[] prepareDeviceSignature(
            byte[] pdfBytes, X509Certificate certificate, Appearance appearance) throws Exception {
        ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
        CertSignController.sign(
                pdfDocumentFactory,
                new ByteArrayMultipartFile(pdfBytes, "document.pdf", "application/pdf"),
                outputStream,
                CertSignController.CreateSignature.placeholder(certificate),
                appearance,
                signatureLogoStore);
        return outputStream.toByteArray();
    }

    @Override
    public byte[] embedDeviceSignature(byte[] prepared, byte[] cms, X509Certificate certificate)
            throws Exception {
        return ExternalSignature.embed(prepared, cms, certificate);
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
