package stirling.software.common.signing;

import java.util.Locale;

/**
 * PAdES baseline conformance levels (ETSI EN 319 142-1). Each level includes everything below it.
 */
public enum PadesLevel {
    B_B("B-B"),
    /** Adds an RFC 3161 signature timestamp from a time-stamp authority. */
    B_T("B-T"),
    /**
     * Adds a Document Security Store holding every certificate and revocation response needed to
     * validate the signature after its certificates expire or are revoked.
     */
    B_LT("B-LT"),
    /** Adds a document timestamp over the signature and its validation data. */
    B_LTA("B-LTA");

    private final String label;

    PadesLevel(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }

    public boolean includes(PadesLevel other) {
        return compareTo(other) >= 0;
    }

    /**
     * Accepts the ETSI label ({@code B-LT}) or the constant name ({@code B_LT}), case-insensitive;
     * blank means {@link #B_B}.
     *
     * @throws IllegalArgumentException for anything else
     */
    public static PadesLevel parse(String value) {
        if (value == null || value.isBlank()) {
            return B_B;
        }
        String normalised = value.strip().toUpperCase(Locale.ROOT).replace('-', '_');
        for (PadesLevel level : values()) {
            if (level.name().equals(normalised)) {
                return level;
            }
        }
        throw new IllegalArgumentException(
                "Unknown signature level '" + value + "': use AUTO, B-B, B-T, B-LT or B-LTA");
    }
}
