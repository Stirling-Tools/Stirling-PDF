package stirling.software.proprietary.formdetection.model;

/**
 * One detected form field, as returned by the detect endpoint.
 *
 * @param type AcroForm field type (text|checkbox|radio|signature)
 * @param page zero-based page index
 * @param rectInPdfPoints rectangle in PDF points (bottom-left origin)
 * @param confidence detection confidence 0-1
 * @param label human-readable label derived from nearby text, or {@code null} when none was found
 * @param suggestedName unique machine-safe AcroForm partial name, derived from the label or the
 *     field type/page/index fallback
 */
public record DetectedField(
        String type,
        int page,
        RectPt rectInPdfPoints,
        double confidence,
        String label,
        String suggestedName) {

    /** Compatibility constructor for callers that only know the detected geometry. */
    public DetectedField(String type, int page, RectPt rectInPdfPoints, double confidence) {
        this(type, page, rectInPdfPoints, confidence, null, null);
    }

    /** Rectangle in PDF points, bottom-left origin (PDF user space). */
    public record RectPt(double x, double y, double w, double h) {}
}
