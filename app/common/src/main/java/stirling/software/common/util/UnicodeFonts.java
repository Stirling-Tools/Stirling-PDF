package stirling.software.common.util;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.Optional;

import org.apache.fontbox.ttf.CmapLookup;
import org.apache.fontbox.ttf.TTFParser;
import org.apache.fontbox.ttf.TrueTypeFont;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.pdmodel.DefaultResourceCache;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.springframework.core.io.ClassPathResource;

import lombok.extern.slf4j.Slf4j;

/**
 * Bundled Noto faces, loaded per document on demand and embedded as subsets; tried Noto Sans, then
 * script faces, then CJK. Not thread-safe; use one instance per document.
 */
@Slf4j
public final class UnicodeFonts {

    private static final List<String> FACES =
            List.of(
                    "static/fonts/NotoSans-Regular.ttf",
                    "static/fonts/NotoSansArabic-Regular.ttf",
                    "static/fonts/NotoSansHebrew-Regular.ttf",
                    "static/fonts/NotoSansThai-Regular.ttf",
                    "static/fonts/NotoSansDevanagari-Regular.ttf",
                    "static/fonts/NotoSansMalayalam-Regular.ttf",
                    "static/fonts/NotoSerifTibetan-Regular.ttf",
                    "static/fonts/NotoSansSC-Regular.ttf",
                    "static/fonts/NotoSansTC-Regular.ttf",
                    "static/fonts/NotoSansJP-Regular.ttf",
                    "static/fonts/NotoSansKR-Regular.ttf");

    private final PDDocument document;
    private final CmapLookup[] cmaps = new CmapLookup[FACES.size()];
    private final TrueTypeFont[] parsed = new TrueTypeFont[FACES.size()];
    private final PDType0Font[] fonts = new PDType0Font[FACES.size()];
    private final boolean[] unavailable = new boolean[FACES.size()];

    public UnicodeFonts(PDDocument document) {
        this.document = document;
    }

    /** Noto Sans; throws if it cannot be read, since every other lookup falls back to it. */
    public PDType0Font primary() throws IOException {
        if (!load(0)) {
            throw new IOException("Bundled font " + FACES.getFirst() + " is unavailable");
        }
        return font(0);
    }

    public Optional<PDType0Font> covering(int codePoint) throws IOException {
        for (int index = 0; index < FACES.size(); index++) {
            if (load(index) && cmaps[index].getGlyphId(codePoint) != 0) {
                return Optional.of(font(index));
            }
        }
        return Optional.empty();
    }

    public Optional<PDType0Font> covering(String text) throws IOException {
        for (int index = 0; index < FACES.size(); index++) {
            if (load(index) && covers(cmaps[index], text)) {
                return Optional.of(font(index));
            }
        }
        return Optional.empty();
    }

    /**
     * Lists {@code font} in {@code resources} so appearance generation reuses this instance and
     * subsets the glyphs it draws. Returns the resource name, reusing one already there.
     */
    public String addToResources(PDResources resources, PDType0Font font) throws IOException {
        COSDictionary fontDicts = resources.getCOSObject().getCOSDictionary(COSName.FONT);
        if (fontDicts == null) {
            fontDicts = new COSDictionary();
            resources.getCOSObject().setItem(COSName.FONT, fontDicts);
        }
        for (COSName key : fontDicts.keySet()) {
            if (fontDicts.getItem(key) instanceof COSObject existing
                    && existing.getObject() == font.getCOSObject()) {
                return key.getName();
            }
        }
        COSObject reference = new COSObject(font.getCOSObject());
        int suffix = 1;
        while (fontDicts.containsKey(COSName.getPDFName("StirlingUnicode" + suffix))) {
            suffix++;
        }
        COSName name = COSName.getPDFName("StirlingUnicode" + suffix);
        fontDicts.setItem(name, reference);
        if (document.getResourceCache() == null) {
            // Big or low-memory loads disable the cache; appearances must get this font back.
            document.setResourceCache(new DefaultResourceCache());
        }
        document.getResourceCache().put(reference, font);
        PDAppearanceStream scratch = new PDAppearanceStream(document);
        scratch.setResources(new PDResources());
        try (PDPageContentStream stream =
                new PDPageContentStream(document, scratch, OutputStream.nullOutputStream())) {
            stream.beginText();
            stream.setFont(font, 1);
            stream.endText();
        }
        return name.getName();
    }

    private static boolean covers(CmapLookup cmap, String text) {
        return text.codePoints().allMatch(codePoint -> cmap.getGlyphId(codePoint) != 0);
    }

    private PDType0Font font(int index) throws IOException {
        if (fonts[index] == null) {
            fonts[index] = PDType0Font.load(document, parsed[index], true);
        }
        return fonts[index];
    }

    private boolean load(int index) {
        if (cmaps[index] != null) {
            return true;
        }
        if (unavailable[index]) {
            return false;
        }
        try (InputStream in = new ClassPathResource(FACES.get(index)).getInputStream()) {
            TrueTypeFont ttf = new TTFParser().parse(new RandomAccessReadBuffer(in));
            document.registerTrueTypeFontForClosing(ttf);
            parsed[index] = ttf;
            cmaps[index] = ttf.getUnicodeCmapLookup();
            return true;
        } catch (IOException e) {
            log.warn("Bundled font {} unavailable: {}", FACES.get(index), e.getMessage());
            unavailable[index] = true;
            return false;
        }
    }
}
