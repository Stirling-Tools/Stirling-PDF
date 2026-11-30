package stirling.software.common.util;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.Character.UnicodeScript;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.apache.fontbox.ttf.CmapLookup;
import org.apache.fontbox.ttf.TTFParser;
import org.apache.fontbox.ttf.TrueTypeFont;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.springframework.core.io.ClassPathResource;

import lombok.extern.slf4j.Slf4j;

@Slf4j
final class FieldFontFallback {

    private static final String NOTO_SANS = "static/fonts/NotoSans-Regular.ttf";
    private static final String NOTO_SC = "static/fonts/NotoSansSC-Regular.ttf";
    private static final String NOTO_TC = "static/fonts/NotoSansTC-Regular.ttf";
    private static final String NOTO_JP = "static/fonts/NotoSansJP-Regular.ttf";
    private static final String NOTO_KR = "static/fonts/NotoSansKR-Regular.ttf";
    private static final String NOTO_ARABIC = "static/fonts/NotoSansArabic-Regular.ttf";
    private static final String NOTO_HEBREW = "static/fonts/NotoSansHebrew-Regular.ttf";
    private static final String NOTO_THAI = "static/fonts/NotoSansThai-Regular.ttf";
    private static final String NOTO_DEVANAGARI = "static/fonts/NotoSansDevanagari-Regular.ttf";
    private static final String NOTO_MALAYALAM = "static/fonts/NotoSansMalayalam-Regular.ttf";
    private static final String NOTO_TIBETAN = "static/fonts/NotoSerifTibetan-Regular.ttf";

    private static final List<String> ALL_FACES =
            List.of(
                    NOTO_SANS,
                    NOTO_SC,
                    NOTO_TC,
                    NOTO_JP,
                    NOTO_KR,
                    NOTO_ARABIC,
                    NOTO_HEBREW,
                    NOTO_THAI,
                    NOTO_DEVANAGARI,
                    NOTO_MALAYALAM,
                    NOTO_TIBETAN);

    private static final Map<UnicodeScript, List<String>> FACES_BY_SCRIPT =
            Map.ofEntries(
                    Map.entry(UnicodeScript.HAN, List.of(NOTO_SC, NOTO_TC, NOTO_JP, NOTO_KR)),
                    Map.entry(UnicodeScript.HIRAGANA, List.of(NOTO_JP)),
                    Map.entry(UnicodeScript.KATAKANA, List.of(NOTO_JP)),
                    Map.entry(UnicodeScript.HANGUL, List.of(NOTO_KR)),
                    Map.entry(UnicodeScript.ARABIC, List.of(NOTO_ARABIC)),
                    Map.entry(UnicodeScript.HEBREW, List.of(NOTO_HEBREW)),
                    Map.entry(UnicodeScript.THAI, List.of(NOTO_THAI)),
                    Map.entry(UnicodeScript.DEVANAGARI, List.of(NOTO_DEVANAGARI)),
                    Map.entry(UnicodeScript.MALAYALAM, List.of(NOTO_MALAYALAM)),
                    Map.entry(UnicodeScript.TIBETAN, List.of(NOTO_TIBETAN)));

    private static final String RESOURCE_PREFIX = "StirlingUnicode";

    private static final PDType1Font HELVETICA =
            new PDType1Font(Standard14Fonts.FontName.HELVETICA);

    private final PDDocument document;
    private final Map<String, TrueTypeFont> parsed = new HashMap<>();
    private final Map<String, PDType0Font> loaded = new HashMap<>();
    private final Set<String> unavailable = new HashSet<>();
    private final Map<PDType0Font, COSObject> references = new IdentityHashMap<>();

    FieldFontFallback(PDDocument document) {
        this.document = document;
    }

    static boolean helveticaEncodes(String text) {
        try {
            HELVETICA.encode(printable(text));
            return true;
        } catch (IllegalArgumentException | IOException e) {
            return false;
        }
    }

    Optional<PDType0Font> fontCovering(String text) throws IOException {
        String printable = printable(text);
        for (String face : candidates(printable)) {
            TrueTypeFont ttf = parse(face);
            if (ttf != null && covers(ttf.getUnicodeCmapLookup(), printable)) {
                PDType0Font font = loaded.get(face);
                if (font == null) {
                    font = PDType0Font.load(document, ttf, true);
                    embedSubsetOnSave(font);
                    loaded.put(face, font);
                }
                return Optional.of(font);
            }
        }
        return Optional.empty();
    }

    String addToResources(PDResources resources, PDType0Font font) {
        COSObject reference =
                references.computeIfAbsent(font, f -> new COSObject(f.getCOSObject()));
        COSDictionary fonts = resources.getCOSObject().getCOSDictionary(COSName.FONT);
        if (fonts == null) {
            fonts = new COSDictionary();
            resources.getCOSObject().setItem(COSName.FONT, fonts);
        }
        for (Map.Entry<COSName, COSBase> entry : fonts.entrySet()) {
            if (entry.getValue() == reference) {
                return entry.getKey().getName();
            }
        }
        int suffix = 1;
        while (fonts.containsKey(COSName.getPDFName(RESOURCE_PREFIX + suffix))) {
            suffix++;
        }
        COSName name = COSName.getPDFName(RESOURCE_PREFIX + suffix);
        fonts.setItem(name, reference);
        document.getResourceCache().put(reference, font);
        return name.getName();
    }

    private void embedSubsetOnSave(PDType0Font font) throws IOException {
        PDAppearanceStream scratch = new PDAppearanceStream(document);
        scratch.setResources(new PDResources());
        try (PDPageContentStream stream =
                new PDPageContentStream(document, scratch, OutputStream.nullOutputStream())) {
            stream.beginText();
            stream.setFont(font, 1);
            stream.endText();
        }
    }

    private static String printable(String text) {
        StringBuilder out = new StringBuilder(text.length());
        text.codePoints().filter(cp -> !Character.isISOControl(cp)).forEach(out::appendCodePoint);
        return out.toString();
    }

    private static Set<String> candidates(String text) {
        Set<String> faces = new LinkedHashSet<>();
        text.codePoints()
                .mapToObj(UnicodeScript::of)
                .distinct()
                .forEach(script -> faces.addAll(FACES_BY_SCRIPT.getOrDefault(script, List.of())));
        faces.addAll(ALL_FACES);
        return faces;
    }

    private static boolean covers(CmapLookup cmap, String text) {
        return text.codePoints().allMatch(cp -> cmap.getGlyphId(cp) != 0);
    }

    private TrueTypeFont parse(String face) {
        if (unavailable.contains(face)) {
            return null;
        }
        TrueTypeFont cached = parsed.get(face);
        if (cached != null) {
            return cached;
        }
        try (InputStream in = new ClassPathResource(face).getInputStream()) {
            TrueTypeFont ttf = new TTFParser().parse(new RandomAccessReadBuffer(in));
            document.registerTrueTypeFontForClosing(ttf);
            parsed.put(face, ttf);
            return ttf;
        } catch (IOException e) {
            log.warn("Form field font {} unavailable: {}", face, e.getMessage());
            unavailable.add(face);
            return null;
        }
    }
}
