package stirling.software.SPDF.service.keysource;

/** The blank-padded text fields of a PKCS#11 {@code CK_TOKEN_INFO}, already trimmed. */
public record Pkcs11TokenText(String label, String manufacturer, String model, String serial) {}
