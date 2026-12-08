package stirling.software.common.security;

/** Parses and validates a compact JWT. */
@FunctionalInterface
public interface JwtDecoder {
    Jwt decode(String token) throws JwtException;
}
