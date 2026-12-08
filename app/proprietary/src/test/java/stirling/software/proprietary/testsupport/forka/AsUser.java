package stirling.software.proprietary.testsupport.forka;

import java.security.Principal;
import java.util.List;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;

/** Runs a direct controller call with the given principal bound in the security context. */
public final class AsUser {

    private AsUser() {}

    @FunctionalInterface
    public interface Call<T> {
        T call() throws Exception;
    }

    /** Null principal means unauthenticated; a plain Principal is wrapped in a token. */
    public static <T> T as(Principal principal, Call<T> call) {
        SecurityContext previous = SecurityContextHolder.getContext();
        SecurityContext ctx = SecurityContextHolder.createEmptyContext();
        if (principal instanceof Authentication auth) {
            ctx.setAuthentication(auth);
        } else if (principal != null) {
            ctx.setAuthentication(
                    UsernamePasswordAuthenticationToken.authenticated(
                            principal.getName(), null, List.of()));
        }
        SecurityContextHolder.setContext(ctx);
        try {
            return call.call();
        } catch (Exception e) {
            throw AsUser.<RuntimeException>sneaky(e);
        } finally {
            SecurityContextHolder.setContext(previous);
        }
    }

    @SuppressWarnings("unchecked")
    private static <E extends Exception> E sneaky(Exception e) throws E {
        throw (E) e;
    }
}
