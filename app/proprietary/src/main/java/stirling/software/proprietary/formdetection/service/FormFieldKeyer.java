package stirling.software.proprietary.formdetection.service;

import java.io.IOException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDField;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;

import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.formdetection.model.DetectedField;

/**
 * Derives semantic labels and unique AcroForm partial names for detected fields from nearby page
 * text.
 *
 * <p>Candidates are tried in a fixed order: text immediately above the field, text to its left on
 * the same row (or a slightly offset preceding line), then text inside the field. Text segments are
 * extracted in PDF user-space coordinates, the same space as {@link DetectedField.RectPt}, so no
 * coordinate conversion is needed by callers. Existing AcroForm names are treated as taken;
 * applying the result therefore cannot collide with fields already in the document.
 */
@Slf4j
public final class FormFieldKeyer {

    private static final Pattern WHITESPACE = Pattern.compile("\\s+");
    private static final Pattern TRAILING_LABEL_PUNCTUATION = Pattern.compile("[.:]+$");
    private static final Pattern NON_NAME_CHARS = Pattern.compile("[^a-z0-9]+");
    private static final Pattern EDGE_UNDERSCORES = Pattern.compile("^_+|_+$");

    private static final int MAX_SEGMENT_CHARS = 80;
    private static final int MAX_LABEL_CHARS = 60;
    private static final int MAX_NAME_CHARS = 48;
    private static final float MAX_LEFT_GAP_PT = 140f;
    private static final float MAX_ABOVE_GAP_PT = 32f;
    private static final float MIN_ABOVE_GAP_PT = 16f;
    private static final float LEFT_OVERLAP_TOLERANCE_PT = 6f;

    private FormFieldKeyer() {}

    /**
     * Key every detection in {@code detections} against {@code document}. Returns fields in the
     * same order as the input; every result carries a non-null, document-unique {@code
     * suggestedName}. A {@code null} document skips text extraction and existing-field checks and
     * falls back to type/page/index names.
     */
    public static List<DetectedField> key(PDDocument document, List<DetectedField> detections) {
        if (detections == null || detections.isEmpty()) {
            return List.of();
        }

        Set<String> usedNames = existingFieldNames(document);
        Map<Integer, List<TextSegment>> segmentsByPage = new HashMap<>();
        Map<Integer, Set<Integer>> usedSegmentsByPage = new HashMap<>();
        Map<String, Integer> fallbackCounters = new HashMap<>();

        int[] fallbackIndexes = new int[detections.size()];
        for (int i = 0; i < detections.size(); i++) {
            DetectedField field = detections.get(i);
            String counterKey = field.page() + "|" + normalizedType(field.type());
            fallbackIndexes[i] = fallbackCounters.merge(counterKey, 1, Integer::sum);
        }

        List<Integer> order = new ArrayList<>();
        for (int i = 0; i < detections.size(); i++) {
            order.add(i);
        }
        order.sort(
                Comparator.comparingInt((Integer i) -> detections.get(i).page())
                        .thenComparing(
                                Comparator.comparingDouble(
                                                (Integer i) -> fieldCenterY(detections.get(i)))
                                        .reversed())
                        .thenComparingDouble(a -> detections.get(a).rectInPdfPoints().x())
                        .thenComparingInt(Integer::intValue));

        List<DetectedField> result = new ArrayList<>(detections.size());
        for (int i = 0; i < detections.size(); i++) {
            result.add(null);
        }

        for (int index : order) {
            DetectedField field = detections.get(index);
            List<TextSegment> segments =
                    segmentsByPage.computeIfAbsent(
                            field.page(), page -> extractSegments(document, page));
            List<Candidate> candidates = candidatesFor(field, segments);
            Set<Integer> usedSegments =
                    usedSegmentsByPage.computeIfAbsent(field.page(), page -> new HashSet<>());

            Candidate chosen = null;
            for (Candidate candidate : candidates) {
                if (!usedSegments.contains(candidate.segmentIndex())) {
                    chosen = candidate;
                    break;
                }
            }
            if (chosen == null && !candidates.isEmpty()) {
                chosen = candidates.getFirst();
            }
            if (chosen != null) {
                usedSegments.add(chosen.segmentIndex());
            }

            String label = chosen == null ? null : chosen.label();
            String baseName = semanticName(label);
            if (baseName == null) {
                baseName = fallbackName(field.type(), field.page(), fallbackIndexes[index]);
            }
            String uniqueName = uniqueName(baseName, usedNames);

            result.set(
                    index,
                    new DetectedField(
                            field.type(),
                            field.page(),
                            field.rectInPdfPoints(),
                            field.confidence(),
                            label,
                            uniqueName));
        }
        return List.copyOf(result);
    }

    private static double fieldCenterY(DetectedField field) {
        DetectedField.RectPt rect = field.rectInPdfPoints();
        return rect == null ? 0 : rect.y() + rect.h() / 2d;
    }

    private static Set<String> existingFieldNames(PDDocument document) {
        Set<String> names = new HashSet<>();
        if (document == null) {
            return names;
        }
        try {
            PDAcroForm acroForm = document.getDocumentCatalog().getAcroForm();
            if (acroForm == null) {
                return names;
            }
            for (PDField field : acroForm.getFieldTree()) {
                if (field.getPartialName() != null) {
                    names.add(field.getPartialName());
                }
                if (field.getFullyQualifiedName() != null) {
                    names.add(field.getFullyQualifiedName());
                }
            }
        } catch (RuntimeException e) {
            log.debug("Could not read existing AcroForm field names: {}", e.getMessage());
        }
        return names;
    }

    private static List<Candidate> candidatesFor(DetectedField field, List<TextSegment> segments) {
        DetectedField.RectPt rect = field.rectInPdfPoints();
        if (rect == null || segments.isEmpty()) {
            return List.of();
        }
        float fx = (float) rect.x();
        float fy = (float) rect.y();
        float fw = (float) rect.w();
        float fh = (float) rect.h();
        if (fw <= 0f || fh <= 0f) {
            return List.of();
        }
        float fRight = fx + fw;
        float fTop = fy + fh;
        float maxAboveGap = Math.max(MIN_ABOVE_GAP_PT, Math.min(MAX_ABOVE_GAP_PT, fh * 1.5f));
        float overlapTolerance = Math.min(LEFT_OVERLAP_TOLERANCE_PT, fw * 0.25f);

        List<Candidate> candidates = new ArrayList<>();
        for (int i = 0; i < segments.size(); i++) {
            TextSegment segment = segments.get(i);
            String label = cleanLabel(segment.text());
            if (label == null) {
                continue;
            }

            float horizontalGap =
                    Math.max(0f, Math.max(segment.x(), fx) - Math.min(segment.right(), fRight));
            float aboveGap = segment.y() - fTop;
            if (aboveGap >= -2f
                    && aboveGap <= maxAboveGap
                    && horizontalGap <= Math.max(12f, fh * 0.6f)) {
                float distance = Math.max(0f, aboveGap) + horizontalGap * 0.5f;
                candidates.add(new Candidate(i, label, CandidateKind.ABOVE, distance));
            }

            if (segment.x() < fx) {
                float leftGap = fx - segment.right();
                float verticalGap = Math.max(0f, Math.max(segment.y() - fTop, fy - segment.top()));
                float allowedVerticalGap = Math.max(6f, segment.height() * 1.5f);
                if (leftGap >= -overlapTolerance
                        && leftGap <= MAX_LEFT_GAP_PT
                        && verticalGap <= allowedVerticalGap) {
                    float distance = Math.max(0f, leftGap) + verticalGap * 1.5f;
                    candidates.add(new Candidate(i, label, CandidateKind.LEFT, distance));
                }
            }

            float overlap = intersectionArea(segment, fx, fy, fRight, fTop);
            boolean centerInside =
                    segment.centerX() >= fx
                            && segment.centerX() <= fRight
                            && segment.centerY() >= fy
                            && segment.centerY() <= fTop;
            if (centerInside || overlap >= 0.5f * segment.width() * segment.height()) {
                candidates.add(new Candidate(i, label, CandidateKind.INSIDE, -overlap));
            }
        }
        candidates.sort(
                Comparator.comparing(Candidate::kind)
                        .thenComparingDouble(Candidate::distance)
                        .thenComparingInt(Candidate::segmentIndex));
        return candidates;
    }

    private static float intersectionArea(
            TextSegment segment, float fx, float fy, float fRight, float fTop) {
        float overlapWidth =
                Math.max(0f, Math.min(segment.right(), fRight) - Math.max(segment.x(), fx));
        float overlapHeight =
                Math.max(0f, Math.min(segment.top(), fTop) - Math.max(segment.y(), fy));
        return overlapWidth * overlapHeight;
    }

    private static String cleanLabel(String raw) {
        if (raw == null) {
            return null;
        }
        String normalized = WHITESPACE.matcher(raw).replaceAll(" ").trim();
        normalized = TRAILING_LABEL_PUNCTUATION.matcher(normalized).replaceAll("").trim();
        if (normalized.isEmpty()
                || normalized.length() > MAX_SEGMENT_CHARS
                || !containsLetter(normalized)) {
            return null;
        }
        if (normalized.length() > MAX_LABEL_CHARS) {
            normalized = truncateAtWord(normalized, MAX_LABEL_CHARS);
        }
        return normalized.isEmpty() ? null : normalized;
    }

    private static boolean containsLetter(String value) {
        return value.codePoints().anyMatch(Character::isLetter);
    }

    private static String truncateAtWord(String value, int maxChars) {
        int cut = value.substring(0, maxChars).lastIndexOf(' ');
        if (cut < maxChars / 2) {
            cut = maxChars;
        }
        return value.substring(0, cut).trim();
    }

    private static String semanticName(String label) {
        if (label == null) {
            return null;
        }
        String decomposed = Normalizer.normalize(label, Normalizer.Form.NFD);
        StringBuilder name = new StringBuilder();
        boolean lastWasSeparator = true;
        for (int i = 0; i < decomposed.length(); ) {
            int codePoint = decomposed.codePointAt(i);
            i += Character.charCount(codePoint);
            int type = Character.getType(codePoint);
            if (type == Character.NON_SPACING_MARK || type == Character.COMBINING_SPACING_MARK) {
                continue;
            }
            if (codePoint > 127) {
                if (!lastWasSeparator) {
                    name.append('_');
                    lastWasSeparator = true;
                }
                continue;
            }
            char c = (char) codePoint;
            if (c >= 'A' && c <= 'Z') {
                c = (char) (c - 'A' + 'a');
            }
            if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
                name.append(c);
                lastWasSeparator = false;
            } else if (!lastWasSeparator) {
                name.append('_');
                lastWasSeparator = true;
            }
        }
        String candidate = trimUnderscores(name.toString());
        if (candidate.isEmpty()) {
            return null;
        }
        if (!(candidate.charAt(0) >= 'a' && candidate.charAt(0) <= 'z')) {
            candidate = "field_" + candidate;
        }
        candidate = limitName(candidate);
        return candidate.isEmpty() ? null : candidate;
    }

    private static String fallbackName(String type, int pageIndex, int ordinal) {
        String baseType = normalizedType(type);
        if (baseType.isEmpty()) {
            baseType = "field";
        }
        if (!(baseType.charAt(0) >= 'a' && baseType.charAt(0) <= 'z')) {
            baseType = "field_" + baseType;
        }
        String name = baseType + "_p" + (Math.max(0, pageIndex) + 1) + "_" + Math.max(1, ordinal);
        return limitName(name);
    }

    private static String normalizedType(String type) {
        if (type == null) {
            return "";
        }
        String normalized = type.trim().toLowerCase(Locale.ROOT);
        normalized = NON_NAME_CHARS.matcher(normalized).replaceAll("_");
        return trimUnderscores(normalized);
    }

    private static String uniqueName(String baseName, Set<String> usedNames) {
        String base = limitName(baseName);
        if (base.isEmpty()) {
            base = "field";
        }
        String candidate = base;
        int suffix = 2;
        while (usedNames.contains(candidate)) {
            String suffixText = "_" + suffix;
            String stem = base;
            if (stem.length() + suffixText.length() > MAX_NAME_CHARS) {
                stem =
                        trimUnderscores(
                                stem.substring(
                                        0, Math.max(1, MAX_NAME_CHARS - suffixText.length())));
            }
            candidate = stem + suffixText;
            suffix++;
        }
        usedNames.add(candidate);
        return candidate;
    }

    private static String limitName(String name) {
        String limited = name;
        if (limited.length() > MAX_NAME_CHARS) {
            limited = trimUnderscores(limited.substring(0, MAX_NAME_CHARS));
        }
        if (limited.isEmpty()) {
            return "field";
        }
        return limited;
    }

    private static String trimUnderscores(String value) {
        return EDGE_UNDERSCORES.matcher(value).replaceAll("");
    }

    private static List<TextSegment> extractSegments(PDDocument document, int pageIndex) {
        if (document == null || pageIndex < 0 || pageIndex >= document.getNumberOfPages()) {
            return List.of();
        }
        try {
            PDPage page = document.getPage(pageIndex);
            PDRectangle cropBox = page.getCropBox();
            FragmentCollector stripper = new FragmentCollector(cropBox);
            stripper.setSortByPosition(true);
            stripper.setStartPage(pageIndex + 1);
            stripper.setEndPage(pageIndex + 1);
            stripper.getText(document);
            return mergeFragments(stripper.fragments);
        } catch (IOException | RuntimeException e) {
            log.debug(
                    "Could not extract label text from page {}: {}", pageIndex + 1, e.getMessage());
            return List.of();
        }
    }

    private static List<TextSegment> mergeFragments(List<TextFragment> fragments) {
        if (fragments.isEmpty()) {
            return List.of();
        }
        List<TextFragment> sorted = new ArrayList<>(fragments);
        sorted.sort(
                Comparator.comparingDouble(TextFragment::y)
                        .reversed()
                        .thenComparingDouble(TextFragment::x));

        List<List<TextFragment>> lines = new ArrayList<>();
        List<Float> baselines = new ArrayList<>();
        List<Float> lineHeights = new ArrayList<>();
        for (TextFragment fragment : sorted) {
            int bestLine = -1;
            float bestDiff = Float.MAX_VALUE;
            for (int i = 0; i < lines.size(); i++) {
                float tolerance =
                        Math.max(3f, 0.5f * Math.max(fragment.height(), lineHeights.get(i)));
                float diff = Math.abs(fragment.y() - baselines.get(i));
                if (diff <= tolerance && diff < bestDiff) {
                    bestDiff = diff;
                    bestLine = i;
                }
            }
            if (bestLine < 0) {
                lines.add(new ArrayList<>(List.of(fragment)));
                baselines.add(fragment.y());
                lineHeights.add(fragment.height());
            } else {
                List<TextFragment> line = lines.get(bestLine);
                line.add(fragment);
                baselines.set(bestLine, averageBottom(line));
                lineHeights.set(bestLine, Math.max(lineHeights.get(bestLine), fragment.height()));
            }
        }

        List<TextSegment> segments = new ArrayList<>();
        for (List<TextFragment> line : lines) {
            line.sort(Comparator.comparingDouble(TextFragment::x));
            float x = line.getFirst().x();
            float bottom = line.getFirst().y();
            float right = line.getFirst().right();
            float top = line.getFirst().top();
            StringBuilder text = new StringBuilder(line.getFirst().text());
            for (int i = 1; i < line.size(); i++) {
                TextFragment fragment = line.get(i);
                float mergeGap = Math.max(6f, Math.max(fragment.height(), top - bottom));
                if (fragment.x() - right <= mergeGap) {
                    text.append(' ').append(fragment.text());
                    right = Math.max(right, fragment.right());
                    bottom = Math.min(bottom, fragment.y());
                    top = Math.max(top, fragment.top());
                } else {
                    segments.add(
                            new TextSegment(x, bottom, right - x, top - bottom, text.toString()));
                    x = fragment.x();
                    bottom = fragment.y();
                    right = fragment.right();
                    top = fragment.top();
                    text = new StringBuilder(fragment.text());
                }
            }
            segments.add(new TextSegment(x, bottom, right - x, top - bottom, text.toString()));
        }
        return segments;
    }

    private static float averageBottom(List<TextFragment> line) {
        float sum = 0f;
        for (TextFragment fragment : line) {
            sum += fragment.y();
        }
        return sum / line.size();
    }

    private static final class FragmentCollector extends PDFTextStripper {
        private final PDRectangle cropBox;
        private final List<TextFragment> fragments = new ArrayList<>();

        FragmentCollector(PDRectangle cropBox) throws IOException {
            this.cropBox = cropBox;
        }

        @Override
        protected void writeString(String text, List<TextPosition> positions) {
            if (text == null || text.isBlank() || positions == null || positions.isEmpty()) {
                return;
            }
            float minX = Float.POSITIVE_INFINITY;
            float maxRight = Float.NEGATIVE_INFINITY;
            float minTop = Float.POSITIVE_INFINITY;
            float maxBaseline = Float.NEGATIVE_INFINITY;
            for (TextPosition position : positions) {
                float x = position.getXDirAdj();
                float width = Math.max(0f, position.getWidthDirAdj());
                float height = position.getHeightDir();
                if (height <= 0f) {
                    height = position.getFontSizeInPt();
                }
                if (height <= 0f) {
                    height = 1f;
                }
                float baseline = position.getYDirAdj();
                minX = Math.min(minX, x);
                maxRight = Math.max(maxRight, x + width);
                minTop = Math.min(minTop, baseline - height);
                maxBaseline = Math.max(maxBaseline, baseline);
            }
            if (maxRight <= minX) {
                return;
            }
            float pageHeight = cropBox.getHeight();
            float x = minX + cropBox.getLowerLeftX();
            float bottom = pageHeight - maxBaseline + cropBox.getLowerLeftY();
            float height = Math.max(1f, maxBaseline - minTop);
            fragments.add(new TextFragment(x, bottom, maxRight - minX, height, text.trim()));
        }

        @Override
        protected void writeWordSeparator() {
            // Words are captured as separate fragments and joined spatially in mergeFragments.
        }

        @Override
        protected void writeLineSeparator() {
            // Lines are recovered from fragment coordinates, not extraction order.
        }
    }

    private enum CandidateKind {
        ABOVE,
        LEFT,
        INSIDE
    }

    private record Candidate(int segmentIndex, String label, CandidateKind kind, float distance) {}

    private record TextFragment(float x, float y, float width, float height, String text) {
        float right() {
            return x + width;
        }

        float top() {
            return y + height;
        }
    }

    private record TextSegment(float x, float y, float width, float height, String text) {
        float right() {
            return x + width;
        }

        float top() {
            return y + height;
        }

        float centerX() {
            return x + width / 2f;
        }

        float centerY() {
            return y + height / 2f;
        }
    }
}
