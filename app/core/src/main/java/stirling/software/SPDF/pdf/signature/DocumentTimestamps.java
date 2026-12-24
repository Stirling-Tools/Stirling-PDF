package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.util.Calendar;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;

import stirling.software.SPDF.service.TimestampAuthorityService;

/** RFC 3161 document timestamps (ISO 32000-2 12.8.5), the PAdES B-LTA archive timestamp. */
public final class DocumentTimestamps {

    private DocumentTimestamps() {}

    /**
     * Registers a document timestamp on {@code document}; the caller must save it incrementally,
     * which is when the TSA is contacted. {@code tsaUrl} must already be allowlisted. {@code
     * strict} refuses a token whose signing certificate validators would reject.
     */
    public static void add(
            PDDocument document,
            TimestampAuthorityService timestampAuthority,
            String tsaUrl,
            boolean strict)
            throws IOException {
        PDSignature signature = new PDSignature();
        signature.setType(COSName.DOC_TIME_STAMP);
        signature.setFilter(PDSignature.FILTER_ADOBE_PPKLITE);
        signature.setSubFilter(COSName.getPDFName("ETSI.RFC3161"));
        signature.setSignDate(Calendar.getInstance());
        document.addSignature(
                signature,
                content -> timestampAuthority.timestamp(content, tsaUrl, strict).getEncoded());
        dropAppearance(document, signature);
    }

    // Validators treat a new field's appearance as a form change, which DocMDP P=1 forbids, so the
    // empty stream PDFBox adds would make the archive timestamp break a no-changes certification.
    private static void dropAppearance(PDDocument document, PDSignature signature)
            throws IOException {
        for (PDSignatureField field : document.getSignatureFields()) {
            if (field.getCOSObject().getDictionaryObject(COSName.V) == signature.getCOSObject()) {
                for (PDAnnotationWidget widget : field.getWidgets()) {
                    widget.getCOSObject().removeItem(COSName.AP);
                }
            }
        }
    }
}
