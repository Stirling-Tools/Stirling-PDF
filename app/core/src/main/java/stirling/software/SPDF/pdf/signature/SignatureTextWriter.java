package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType0Font;

import stirling.software.common.util.BidiTextUtils;
import stirling.software.common.util.UnicodeFonts;

/**
 * Writes visible-signature text in any script the bundled Noto fonts cover. Each character is drawn
 * with the first face that has a glyph for it, so a Latin label with a Japanese or Cyrillic name
 * mixes faces within one line. Faces are parsed only when a character needs them and are embedded
 * as subsets. A character no bundled face covers is drawn as {@code ?}: signing must not fail over
 * display text, and the certificate itself is unaffected.
 *
 * <p>Lines are laid out in visual order (Unicode bidi), so Hebrew and Arabic read right to left
 * within a Latin line. Glyphs are not shaped, so Arabic and Indic text is legible letter by letter
 * but not joined. Not thread-safe; use one instance per document.
 */
public final class SignatureTextWriter {

    private static final int REPLACEMENT = '?';

    private record Run(PDType0Font font, String text) {}

    private final UnicodeFonts fonts;

    public SignatureTextWriter(PDDocument document) {
        this.fonts = new UnicodeFonts(document);
    }

    /** Shows {@code text} at the current text position; the caller is inside BT/ET. */
    public void showText(PDPageContentStream stream, String text, float fontSize)
            throws IOException {
        for (Run run : runs(text)) {
            stream.setFont(run.font(), fontSize);
            stream.showText(run.text());
        }
    }

    public float width(String text, float fontSize) throws IOException {
        float units = 0;
        for (Run run : runs(text)) {
            units += run.font().getStringWidth(run.text());
        }
        return units / 1000 * fontSize;
    }

    static String visualOrder(String text) {
        return BidiTextUtils.visualOrder(text);
    }

    private List<Run> runs(String logical) throws IOException {
        String text = visualOrder(logical);
        List<Run> runs = new ArrayList<>();
        PDType0Font current = null;
        StringBuilder pending = new StringBuilder();
        for (int i = 0; i < text.length(); ) {
            int codePoint = text.codePointAt(i);
            i += Character.charCount(codePoint);
            PDType0Font font = fonts.covering(codePoint).orElse(null);
            if (font == null) {
                font = fonts.primary();
                codePoint = REPLACEMENT;
            }
            if (font != current && !pending.isEmpty()) {
                runs.add(new Run(current, pending.toString()));
                pending.setLength(0);
            }
            current = font;
            pending.appendCodePoint(codePoint);
        }
        if (!pending.isEmpty()) {
            runs.add(new Run(current, pending.toString()));
        }
        return runs;
    }
}
