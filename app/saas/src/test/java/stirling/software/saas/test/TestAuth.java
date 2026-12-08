package stirling.software.saas.test;

import java.security.Principal;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.SecurityContextHolder;

/**
 * Resource methods now read the caller from {@link SecurityContextHolder} instead of a Spring
 * {@code Authentication} parameter; these run a call as a given caller.
 */
public final class TestAuth {

    private TestAuth() {}

    @FunctionalInterface
    public interface Call<T> {
        T call() throws Exception;
    }

    @FunctionalInterface
    public interface VoidCall {
        void call() throws Exception;
    }

    public static <T> T as(Principal caller, Call<T> call) {
        SecurityContextHolder.getContext().setAuthentication(toAuthentication(caller));
        try {
            return call.call();
        } catch (Exception e) {
            throw TestAuth.<RuntimeException>sneaky(e);
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    public static void as(Principal caller, VoidCall call) {
        as(
                caller,
                () -> {
                    call.call();
                    return null;
                });
    }

    private static Authentication toAuthentication(Principal caller) {
        if (caller == null || caller instanceof Authentication) {
            return (Authentication) caller;
        }
        throw new IllegalArgumentException("Not an Authentication: " + caller);
    }

    @SuppressWarnings("unchecked")
    private static <E extends Throwable> E sneaky(Throwable e) throws E {
        throw (E) e;
    }
}
