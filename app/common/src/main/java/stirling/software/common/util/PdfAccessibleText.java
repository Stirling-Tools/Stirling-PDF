package stirling.software.common.util;

import java.io.IOException;
import java.io.InputStream;

import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.documentinterchange.markedcontent.PDPropertyList;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;

import stirling.software.common.io.ClassPathResource;

/** Helpers for drawing text that stays PDF/UA and PDF/A safe: embedded fonts, tagged artifacts. */
public final class PdfAccessibleText {

    /** Bundled faces, metric-compatible with Helvetica, Times and Courier. */
    public enum Face {
        SANS("LiberationSans-Regular"),
        SANS_BOLD("LiberationSans-Bold"),
        SERIF("LiberationSerif-Regular"),
        MONO("LiberationMono-Regular");

        private final String path;

        Face(String file) {
            this.path = "static/fonts/" + file + ".ttf";
        }
    }

    /** Pagination artifact subtypes; screen readers skip these. */
    public enum Pagination {
        HEADER("Header"),
        FOOTER("Footer"),
        WATERMARK("Watermark"),
        OTHER(null);

        private final String subtype;

        Pagination(String subtype) {
            this.subtype = subtype;
        }
    }

    private PdfAccessibleText() {}

    /** Embeds a subset of {@code face}; call once per document, as each call adds a font. */
    public static PDFont embedFont(PDDocument document, Face face) throws IOException {
        try (InputStream in = new ClassPathResource(face.path).getInputStream()) {
            return PDType0Font.load(document, in);
        }
    }

    /** Opens a pagination artifact; close it with {@code contentStream.endMarkedContent()}. */
    public static void beginArtifact(PDPageContentStream contentStream, Pagination type)
            throws IOException {
        COSDictionary props = new COSDictionary();
        props.setName(COSName.TYPE, "Pagination");
        if (type.subtype != null) {
            props.setName(COSName.SUBTYPE, type.subtype);
        }
        contentStream.beginMarkedContent(COSName.ARTIFACT, PDPropertyList.create(props));
    }
}
