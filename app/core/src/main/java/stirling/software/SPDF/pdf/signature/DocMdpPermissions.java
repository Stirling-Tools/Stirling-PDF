package stirling.software.SPDF.pdf.signature;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;

/**
 * Turns a signature into a certification signature (ISO 32000-1 12.8.2.2, DocMDP). Viewers then
 * show "Certified by" and treat any later change outside {@code level} as tampering. DSS and
 * document-timestamp updates stay allowed at every level.
 */
public final class DocMdpPermissions {

    private DocMdpPermissions() {}

    /**
     * Must run before {@code addSignature}, on a document that has no signatures yet: only the
     * first signature in a file may certify it.
     *
     * @param level 1 no changes, 2 form filling and further signatures, 3 also annotations
     */
    public static void apply(PDDocument doc, PDSignature signature, int level) {
        if (level < 1 || level > 3) {
            throw new IllegalArgumentException("Certification level must be 1, 2 or 3: " + level);
        }
        COSDictionary transformParams = new COSDictionary();
        transformParams.setItem(COSName.TYPE, COSName.getPDFName("TransformParams"));
        transformParams.setInt(COSName.P, level);
        transformParams.setName(COSName.V, "1.2");
        transformParams.setNeedToBeUpdated(true);

        COSDictionary reference = new COSDictionary();
        reference.setItem(COSName.TYPE, COSName.getPDFName("SigRef"));
        reference.setItem(COSName.getPDFName("TransformMethod"), COSName.DOCMDP);
        reference.setItem(COSName.getPDFName("TransformParams"), transformParams);
        reference.setNeedToBeUpdated(true);

        COSArray references = new COSArray();
        references.add(reference);
        references.setNeedToBeUpdated(true);
        signature.getCOSObject().setItem(COSName.getPDFName("Reference"), references);

        COSDictionary perms = new COSDictionary();
        perms.setItem(COSName.DOCMDP, signature);
        perms.setNeedToBeUpdated(true);
        COSDictionary catalog = doc.getDocumentCatalog().getCOSObject();
        catalog.setItem(COSName.PERMS, perms);
        catalog.setNeedToBeUpdated(true);
    }
}
