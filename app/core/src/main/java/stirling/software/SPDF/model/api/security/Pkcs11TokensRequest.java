package stirling.software.SPDF.model.api.security;

/** Lists the tokens of an allowlisted PKCS#11 module; {@code slot} null means every slot. */
public record Pkcs11TokensRequest(String libraryPath, Long slot) {}
