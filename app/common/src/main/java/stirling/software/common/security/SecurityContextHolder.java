package stirling.software.common.security;

/**
 * Thread-bound {@link SecurityContext}. Request filters populate it; setting an authentication also
 * updates the Quarkus {@code SecurityIdentity}, so {@code @RolesAllowed} sees the same user.
 */
public final class SecurityContextHolder {

    private static final ThreadLocal<SecurityContext> CONTEXT = new ThreadLocal<>();

    private SecurityContextHolder() {}

    public static SecurityContext getContext() {
        SecurityContext context = CONTEXT.get();
        if (context == null) {
            context = createEmptyContext();
            CONTEXT.set(context);
        }
        return context;
    }

    static SecurityContext getContextOrNull() {
        return CONTEXT.get();
    }

    public static void setContext(SecurityContext context) {
        if (context == null) {
            clearContext();
            return;
        }
        CONTEXT.set(context);
        QuarkusIdentityBridge.sync(context.getAuthentication());
    }

    public static void clearContext() {
        CONTEXT.remove();
        QuarkusIdentityBridge.sync(null);
    }

    public static SecurityContext createEmptyContext() {
        return new SecurityContextImpl();
    }

    /** The current authentication, or {@code null} when absent or anonymous. */
    public static Authentication currentAuthentication() {
        SecurityContext context = CONTEXT.get();
        Authentication auth = context == null ? null : context.getAuthentication();
        return auth == null || auth instanceof AnonymousAuthenticationToken ? null : auth;
    }

    /** The current principal if it is a {@code type}, else {@code null}. */
    public static <T> T currentPrincipal(Class<T> type) {
        Authentication auth = currentAuthentication();
        Object principal = auth == null ? null : auth.getPrincipal();
        return type.isInstance(principal) ? type.cast(principal) : null;
    }
}
