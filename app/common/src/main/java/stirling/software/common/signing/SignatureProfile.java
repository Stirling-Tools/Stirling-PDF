package stirling.software.common.signing;

/**
 * How a PDF signature is built beyond its key and appearance.
 *
 * @param level the highest level to build
 * @param floor the lowest level that is acceptable. Equal to {@code level} for a strict request;
 *     lower for an automatic one, which falls back level by level when a timestamp authority or
 *     revocation data cannot be reached, but never below the floor.
 * @param tsaUrl time-stamp authority for B-T and above; null uses the configured default. Callers
 *     must still check it against the administrator's allowlist before contacting it.
 * @param certificationLevel 0 for an approval signature; 1 to 3 certify the document (DocMDP): 1 no
 *     changes, 2 form filling and signing, 3 also annotations. Only the first signature in a
 *     document may certify it.
 */
public record SignatureProfile(
        PadesLevel level, PadesLevel floor, String tsaUrl, int certificationLevel) {

    /** The level an automatic profile aims for: B-LTA is left to an explicit request. */
    public static final PadesLevel AUTOMATIC_TARGET = PadesLevel.B_LT;

    public static final SignatureProfile BASELINE = strict(PadesLevel.B_B, null, 0);

    public SignatureProfile {
        if (level == null) {
            level = PadesLevel.B_B;
        }
        if (floor == null) {
            floor = level;
        }
        if (!level.includes(floor)) {
            throw new IllegalArgumentException(
                    "Signature level " + level.label() + " is below its floor " + floor.label());
        }
        if (certificationLevel < 0 || certificationLevel > 3) {
            throw new IllegalArgumentException(
                    "Certification level must be 0 to 3, was " + certificationLevel);
        }
    }

    public static SignatureProfile strict(PadesLevel level, String tsaUrl, int certificationLevel) {
        return new SignatureProfile(level, level, tsaUrl, certificationLevel);
    }

    public static SignatureProfile automatic(
            PadesLevel floor, String tsaUrl, int certificationLevel) {
        PadesLevel target = floor.includes(AUTOMATIC_TARGET) ? floor : AUTOMATIC_TARGET;
        return new SignatureProfile(target, floor, tsaUrl, certificationLevel);
    }

    public SignatureProfile withTsaUrl(String url) {
        return new SignatureProfile(level, floor, url, certificationLevel);
    }

    public boolean automatic() {
        return level != floor;
    }

    public boolean timestamped() {
        return level.includes(PadesLevel.B_T);
    }

    /** Whether {@code achieved} may stand in for this profile's level. */
    public boolean accepts(PadesLevel achieved) {
        return achieved.includes(floor);
    }
}
