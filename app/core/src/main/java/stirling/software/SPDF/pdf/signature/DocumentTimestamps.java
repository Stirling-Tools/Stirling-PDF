package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.util.Calendar;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;

import stirling.software.SPDF.service.TimestampAuthorityService;

/** RFC 3161 document timestamps (ISO 32000-2 12.8.5), the PAdES B-LTA archive timestamp. */
public final class DocumentTimestamps {

    private DocumentTimestamps() {}

    /**
     * Registers a document timestamp on {@code document}; the caller must save it incrementally,
     * which is when the TSA is contacted. {@code tsaUrl} must already be allowlisted.
     */
    public static void add(
            PDDocument document, TimestampAuthorityService timestampAuthority, String tsaUrl)
            throws IOException {
        PDSignature signature = new PDSignature();
        signature.setType(COSName.DOC_TIME_STAMP);
        signature.setFilter(PDSignature.FILTER_ADOBE_PPKLITE);
        signature.setSubFilter(COSName.getPDFName("ETSI.RFC3161"));
        signature.setSignDate(Calendar.getInstance());
        document.addSignature(
                signature, content -> timestampAuthority.timestamp(content, tsaUrl).getEncoded());
    }
}
