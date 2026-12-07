package stirling.software.SPDF.service.ocr;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSNumber;
import org.apache.pdfbox.cos.COSString;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SkewedWordsTest {

    private static final PDType1Font FONT = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
    private static final String[] WORDS =
            "Several risks remain. Supplier lead times are still volatile, and two depots need roof"
                    .split(" ");

    @Test
    void levelledWordsKeepTheMidpointOfTheirBaseline() throws IOException {
        double turn = Math.toRadians(4);
        double cos = Math.cos(turn);
        double sin = Math.sin(turn);
        try (PDDocument layer = layer(4)) {
            SkewedWords.level(layer, 0);

            List<double[]> placed = wordMatrices(layer);
            double along = 0;
            for (int i = 0; i < WORDS.length; i++) {
                double width = width(i);
                double[] expected = {
                    cos, 0, 0, cos, 50 + along * cos, 700 + along * sin + sin * width / 2
                };
                assertArrayEquals(expected, placed.get(i), 0.01, WORDS[i]);
                along += width;
            }
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {0, 90})
    void levelAndRotatedTextIsLeftAlone(int degrees) throws IOException {
        try (PDDocument layer = layer(degrees)) {
            byte[] before = contents(layer);

            SkewedWords.level(layer, 0);

            assertArrayEquals(before, contents(layer));
        }
    }

    @Test
    void streamsTesseractDoesNotWriteAreLeftAlone() throws IOException {
        try (PDDocument layer = layer(4, " 0 -12 TD")) {
            byte[] before = contents(layer);

            SkewedWords.level(layer, 0);

            assertArrayEquals(before, contents(layer));
        }
    }

    /** A straightened read is turned back counter-clockwise about the page centre. */
    @Test
    void wordsReadFromAStraightenedCopyGoBackOverTheScan() throws IOException {
        double turn = Math.toRadians(5);
        double cos = Math.cos(turn);
        double sin = Math.sin(turn);
        try (PDDocument layer = layer(0)) {
            SkewedWords.level(layer, 5);

            double x = 50 - 306;
            double y = 700 - 396;
            double[] expected = {
                cos,
                0,
                0,
                cos,
                x * cos - y * sin + 306,
                x * sin + y * cos + 396 + sin * width(0) / 2
            };
            assertArrayEquals(expected, wordMatrices(layer).get(0), 0.01);
        }
    }

    /**
     * A text-only page shaped like TessPDFRenderer's: one line of {@link #WORDS} at {@code
     * degrees}, each word placed with {@code Td} along the line from the one before.
     */
    private static PDDocument layer(int degrees, String... extra) throws IOException {
        PDDocument document = new PDDocument();
        PDPage page = new PDPage(PDRectangle.LETTER);
        document.addPage(page);
        PDResources resources = new PDResources();
        resources.put(COSName.getPDFName("f-0-0"), FONT);
        page.setResources(resources);
        double cos = Math.cos(Math.toRadians(degrees));
        double sin = Math.sin(Math.toRadians(degrees));
        StringBuilder content = new StringBuilder("q 612 0 0 792 0 0 cm Q\nBT\n3 Tr ");
        content.append(
                String.format(
                        Locale.ROOT,
                        "%.6f %.6f %.6f %.6f 50 700 Tm /f-0-0 10 Tf",
                        cos,
                        sin,
                        -sin,
                        cos));
        for (int i = 0; i < WORDS.length; i++) {
            if (i > 0) content.append(String.format(Locale.ROOT, " %.4f 0 Td", width(i - 1)));
            content.append(" 100 Tz [ (").append(shown(i)).append(") ] TJ");
        }
        for (String operator : extra) content.append(operator);
        content.append("\nET\n");
        PDStream stream = new PDStream(document);
        try (OutputStream out = stream.createOutputStream()) {
            out.write(content.toString().getBytes(StandardCharsets.US_ASCII));
        }
        page.setContents(stream);
        return document;
    }

    /** The word as drawn: followed by a space unless it ends the line, as Tesseract writes it. */
    private static String shown(int index) {
        return WORDS[index] + (index + 1 < WORDS.length ? " " : "");
    }

    private static double width(int index) throws IOException {
        return FONT.getStringWidth(shown(index)) / 1000 * 10;
    }

    /** The Tm in force for each word, in drawing order. */
    private static List<double[]> wordMatrices(PDDocument layer) throws IOException {
        List<Object> tokens = new PDFStreamParser(contents(layer)).parse();
        List<double[]> matrices = new ArrayList<>();
        double[] current = null;
        for (int i = 0; i < tokens.size(); i++) {
            if (!(tokens.get(i) instanceof Operator op)) continue;
            if ("Tm".equals(op.getName())) {
                current = new double[6];
                for (int k = 0; k < 6; k++) {
                    current[k] = ((COSNumber) tokens.get(i - 6 + k)).floatValue();
                }
            } else if ("TJ".equals(op.getName())
                    && tokens.get(i - 1) instanceof COSArray array
                    && array.get(0) instanceof COSString) {
                matrices.add(current);
            }
        }
        return matrices;
    }

    private static byte[] contents(PDDocument layer) throws IOException {
        try (var in = layer.getPage(0).getContents()) {
            return in.readAllBytes();
        }
    }
}
