package stirling.software.common.security;

/** A principal that knows its own name. */
public interface AuthenticatedPrincipal {
    String getName();
}
