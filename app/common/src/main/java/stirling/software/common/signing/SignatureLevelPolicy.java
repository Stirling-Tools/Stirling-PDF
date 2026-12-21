package stirling.software.common.signing;

import java.util.Locale;

import stirling.software.common.model.ApplicationProperties;

/**
 * Turns a requested signature level into a {@link SignatureProfile} under the administrator's
 * {@code security.signing} settings: a blank request takes {@code defaultLevel}, {@code AUTO} falls
 * back no lower than {@code minimumLevel}, and an explicit level below the minimum is refused.
 */
public final class SignatureLevelPolicy {

    public static final String AUTOMATIC = "AUTO";

    private SignatureLevelPolicy() {}

    /**
     * @throws IllegalArgumentException when a level is unknown or below the minimum
     */
    public static SignatureProfile profile(
            String requestedLevel,
            String tsaUrl,
            int certificationLevel,
            ApplicationProperties.Security.Signing settings) {
        PadesLevel minimum = PadesLevel.parse(settings.getMinimumLevel());
        String choice =
                requestedLevel == null || requestedLevel.isBlank()
                        ? settings.getDefaultLevel()
                        : requestedLevel;
        if (isAutomatic(choice)) {
            return SignatureProfile.automatic(minimum, tsaUrl, certificationLevel);
        }
        PadesLevel level = PadesLevel.parse(choice);
        if (!level.includes(minimum)) {
            throw new IllegalArgumentException(
                    "this server requires signatures of at least "
                            + minimum.label()
                            + ", "
                            + level.label()
                            + " was requested");
        }
        return SignatureProfile.strict(level, tsaUrl, certificationLevel);
    }

    private static boolean isAutomatic(String choice) {
        if (choice == null || choice.isBlank()) {
            return true;
        }
        String normalised = choice.strip().toUpperCase(Locale.ROOT);
        return normalised.equals(AUTOMATIC) || normalised.equals("AUTOMATIC");
    }
}
