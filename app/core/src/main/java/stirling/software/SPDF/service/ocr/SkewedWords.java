package stirling.software.SPDF.service.ocr;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.List;

import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSFloat;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSNumber;
import org.apache.pdfbox.cos.COSString;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdfwriter.ContentStreamWriter;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.font.PDFont;

/**
 * Lays the words of skewed lines level. TessPDFRenderer draws each word along its line's sloped
 * baseline, and its glyph-less font gives every glyph a text-extraction height of half the font
 * size, so on a page scanned a few degrees off straight the baseline drifted out of that height
 * part-way through a word and extractors split it ("Several risks rem" / "ain"). Each word of a
 * line within {@value #MAX_SKEW_DEGREES} degrees of level is redrawn level and centred where it
 * was, so its glyphs share one baseline and the word still covers its box to within half its width
 * times the slope. Steeper lines are rotated text, which extractors read by direction, and are left
 * as they are, as is a stream using operators TessPDFRenderer does not write.
 *
 * <p>When Tesseract read a straightened copy of the page, every word is first turned back by the
 * same angle about the page centre, so the layer lands on the page as scanned.
 */
final class SkewedWords {

    private static final double MAX_SKEW_DEGREES = 20;

    private SkewedWords() {}

    /**
     * @param readTurn clockwise degrees the image Tesseract read was turned from the page, 0 when
     *     it read the page as is
     */
    static void level(PDDocument textLayer, float readTurn) throws IOException {
        PDPage page = textLayer.getPage(0);
        double[] turnBack = readTurn == 0 ? null : turnBack(page.getMediaBox(), readTurn);
        List<Object> tokens;
        try (var contents = page.getContents()) {
            tokens = new PDFStreamParser(contents.readAllBytes()).parse();
        }
        // Every word gets its own Tm, so the stream's Td and Tm are dropped.
        List<Object> out = new ArrayList<>(tokens.size() * 2);
        List<Object> operands = new ArrayList<>();
        Deque<double[]> saved = new ArrayDeque<>();
        double[] ctm = identity();
        double[] line = identity();
        PDFont font = null;
        float fontSize = 0;
        float scaling = 100;
        boolean changed = false;
        for (Object token : tokens) {
            if (!(token instanceof Operator op)) {
                operands.add(token);
                continue;
            }
            switch (op.getName()) {
                case "BT" -> line = identity();
                case "Tm" -> {
                    double[] matrix = numbers(operands, 6);
                    if (matrix == null) return;
                    line = matrix;
                    operands.clear();
                    continue;
                }
                case "Td" -> {
                    double[] offset = numbers(operands, 2);
                    if (offset == null) return;
                    line = multiply(new double[] {1, 0, 0, 1, offset[0], offset[1]}, line);
                    operands.clear();
                    continue;
                }
                case "Tf" -> {
                    if (operands.size() != 2
                            || !(operands.get(0) instanceof COSName name)
                            || !(operands.get(1) instanceof COSNumber size)) {
                        return;
                    }
                    font = page.getResources() != null ? page.getResources().getFont(name) : null;
                    fontSize = size.floatValue();
                }
                case "Tz" -> {
                    double[] value = numbers(operands, 1);
                    if (value == null) return;
                    scaling = (float) value[0];
                }
                case "TJ", "Tj" -> {
                    // Words are placed in page space, which only holds with no transform in force.
                    if (operands.size() != 1 || !Arrays.equals(ctm, identity())) return;
                    double width = width(operands.get(0), font, fontSize, scaling);
                    double[] placed = turnBack == null ? line : multiply(line, turnBack);
                    double[] word = levelled(placed, width);
                    changed |= word != line;
                    for (double value : word) out.add(new COSFloat((float) value));
                    out.add(Operator.getOperator("Tm"));
                }
                case "q" -> saved.push(ctm);
                case "Q" -> {
                    if (saved.isEmpty()) return;
                    ctm = saved.pop();
                }
                case "cm" -> {
                    double[] matrix = numbers(operands, 6);
                    if (matrix == null) return;
                    ctm = multiply(matrix, ctm);
                }
                case "TD", "T*", "'", "\"", "Tc", "Tw" -> {
                    return;
                }
                default -> {}
            }
            out.addAll(operands);
            out.add(op);
            operands.clear();
        }
        if (!changed) return;
        out.addAll(operands);
        PDStream rewritten = new PDStream(textLayer);
        try (OutputStream stream = rewritten.createOutputStream(COSName.FLATE_DECODE)) {
            new ContentStreamWriter(stream).writeTokens(out);
        }
        page.setContents(rewritten);
    }

    /**
     * {@code line} made level, keeping the word's horizontal extent and the midpoint of its
     * baseline; {@code line} itself when it is level already or not a small rotation.
     */
    static double[] levelled(double[] line, double width) {
        double a = line[0], b = line[1], c = line[2], d = line[3];
        double scale = Math.hypot(a, b);
        boolean rotation = Math.abs(a - d) <= 0.01 * scale && Math.abs(b + c) <= 0.01 * scale;
        if (b == 0
                || a <= 0
                || !rotation
                || Math.abs(Math.toDegrees(Math.atan2(b, a))) > MAX_SKEW_DEGREES) {
            return line;
        }
        return new double[] {a, 0, 0, d, line[4], line[5] + b * width / 2};
    }

    /** The word's advance in unscaled text space, or 0 when the font is unknown. */
    private static double width(Object shown, PDFont font, float fontSize, float scaling)
            throws IOException {
        if (font == null) return 0;
        List<COSBase> parts = new ArrayList<>();
        if (shown instanceof COSArray array) {
            array.forEach(parts::add);
        } else if (shown instanceof COSString string) {
            parts.add(string);
        }
        double thousandths = 0;
        for (COSBase part : parts) {
            if (part instanceof COSString string) {
                InputStream codes = new ByteArrayInputStream(string.getBytes());
                while (codes.available() > 0) thousandths += font.getWidth(font.readCode(codes));
            } else if (part instanceof COSNumber adjustment) {
                thousandths -= adjustment.floatValue();
            }
        }
        return thousandths / 1000 * fontSize * scaling / 100;
    }

    /** Turns page space counter-clockwise by {@code degrees} about the centre of {@code box}. */
    private static double[] turnBack(PDRectangle box, double degrees) {
        double cos = Math.cos(Math.toRadians(degrees));
        double sin = Math.sin(Math.toRadians(degrees));
        double x = box.getLowerLeftX() + box.getWidth() / 2;
        double y = box.getLowerLeftY() + box.getHeight() / 2;
        return new double[] {cos, sin, -sin, cos, x - x * cos + y * sin, y - x * sin - y * cos};
    }

    /** {@code first} then {@code second}, in PDF's row-vector order. */
    private static double[] multiply(double[] first, double[] second) {
        return new double[] {
            first[0] * second[0] + first[1] * second[2],
            first[0] * second[1] + first[1] * second[3],
            first[2] * second[0] + first[3] * second[2],
            first[2] * second[1] + first[3] * second[3],
            first[4] * second[0] + first[5] * second[2] + second[4],
            first[4] * second[1] + first[5] * second[3] + second[5]
        };
    }

    private static double[] numbers(List<Object> operands, int count) {
        if (operands.size() != count) return null;
        double[] values = new double[count];
        for (int i = 0; i < count; i++) {
            if (!(operands.get(i) instanceof COSNumber number)) return null;
            values[i] = number.floatValue();
        }
        return values;
    }

    private static double[] identity() {
        return new double[] {1, 0, 0, 1, 0, 0};
    }
}
