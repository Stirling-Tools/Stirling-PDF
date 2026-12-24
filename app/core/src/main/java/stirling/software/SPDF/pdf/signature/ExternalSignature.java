package stirling.software.SPDF.pdf.signature;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateEncodingException;
import java.security.cert.X509Certificate;
import java.util.Collection;
import java.util.HexFormat;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.bouncycastle.cert.jcajce.JcaX509CertificateHolder;
import org.bouncycastle.cms.CMSException;
import org.bouncycastle.cms.CMSProcessableByteArray;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.operator.OperatorCreationException;

import stirling.software.common.util.ExceptionUtils;

/**
 * The newest signature of a PDF whose signature value comes from elsewhere: the bytes it covers,
 * and writing a checked CMS into the zero-filled space left for it.
 */
public final class ExternalSignature {

    private ExternalSignature() {}

    /** The bytes the newest signature's byte range covers, which the device signs. */
    public static byte[] signedContent(byte[] pdf) throws IOException {
        int[] range = newestByteRange(pdf);
        ByteArrayOutputStream content = new ByteArrayOutputStream(range[1] + range[3]);
        content.write(pdf, range[0], range[1]);
        content.write(pdf, range[2], range[3]);
        return content.toByteArray();
    }

    /**
     * Writes {@code cms} into {@code prepared}'s empty signature after checking it signs exactly
     * the covered bytes with {@code certificate}'s key.
     */
    public static byte[] embed(byte[] prepared, byte[] cms, X509Certificate certificate)
            throws IOException {
        int[] range = newestByteRange(prepared);
        int open = range[0] + range[1];
        int close = range[2] - 1;
        if (range[2] + range[3] != prepared.length
                || prepared[open] != '<'
                || prepared[close] != '>') {
            throw invalid("the prepared document's signature does not cover the whole file");
        }
        for (int i = open + 1; i < close; i++) {
            if (prepared[i] != '0') {
                throw invalid("the prepared document is already signed");
            }
        }
        verify(signedContent(prepared), cms, certificate);
        byte[] hex =
                HexFormat.of().withUpperCase().formatHex(cms).getBytes(StandardCharsets.US_ASCII);
        if (hex.length > close - open - 1) {
            throw invalid("the device signature is larger than the space reserved for it");
        }
        byte[] signed = prepared.clone();
        System.arraycopy(hex, 0, signed, open + 1, hex.length);
        return signed;
    }

    static void verify(byte[] content, byte[] cms, X509Certificate certificate) {
        try {
            CMSSignedData signed = new CMSSignedData(new CMSProcessableByteArray(content), cms);
            Collection<SignerInformation> signers = signed.getSignerInfos().getSigners();
            if (signers.size() != 1) {
                throw invalid("the device signature was not made with the declared certificate");
            }
            SignerInformation signer = signers.iterator().next();
            // Validators show the certificate the CMS names, so it must be the declared one.
            if (!signer.getSID().match(new JcaX509CertificateHolder(certificate))
                    || !signer.verify(
                            new JcaSimpleSignerInfoVerifierBuilder().build(certificate))) {
                throw invalid("the device signature was not made with the declared certificate");
            }
        } catch (CMSException
                | CertificateEncodingException
                | OperatorCreationException
                | RuntimeException e) {
            if (e instanceof IllegalArgumentException illegal) {
                throw illegal;
            }
            throw invalid("the device signature was not made with the declared certificate");
        }
    }

    private static int[] newestByteRange(byte[] pdf) throws IOException {
        int[] newest = null;
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            for (PDSignature signature : doc.getSignatureDictionaries()) {
                int[] range = signature.getByteRange();
                // The newest revision's signature sits furthest into the file.
                if (range != null
                        && range.length == 4
                        && (newest == null || range[1] > newest[1])) {
                    newest = range;
                }
            }
        }
        if (newest == null) {
            throw invalid("the document has no signature waiting for a device");
        }
        if (!withinFile(newest, pdf.length)) {
            throw invalid("the document's signature covers bytes the file does not have");
        }
        return newest;
    }

    // An uploaded PDF can claim any range, and callers allocate and index by it.
    private static boolean withinFile(int[] range, int length) {
        for (int value : range) {
            if (value < 0) {
                return false;
            }
        }
        long firstEnd = (long) range[0] + range[1];
        long secondEnd = (long) range[2] + range[3];
        return firstEnd < range[2] && secondEnd <= length;
    }

    private static IllegalArgumentException invalid(String detail) {
        return ExceptionUtils.createIllegalArgumentException(
                "error.invalidArgument", "Invalid argument: {0}", detail);
    }
}
