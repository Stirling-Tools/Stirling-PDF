package stirling.software.SPDF.model.api.security;

/**
 * A fingerprint of what is connected: card readers and their cards, PKCS#11 tokens of modules
 * already loaded, and the certificates in the OS store. Only equality between two revisions means
 * anything.
 */
public record HardwarePresence(String revision) {}
