package stirling.software.proprietary.accountlink;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import stirling.software.common.web.mvc.InterceptorRegistration;
import stirling.software.common.web.mvc.InterceptorRegistry;

class AccountLinkWebMvcConfigTest {

    private static final String TAURI_MODE = "STIRLING_PDF_TAURI_MODE";

    private final InstanceEntitlementInterceptor interceptor =
            mock(InstanceEntitlementInterceptor.class);
    private final InterceptorRegistry registry = new InterceptorRegistry();

    private boolean gateRegistered() {
        return registry.getRegistrations().stream()
                .map(InterceptorRegistration::getInterceptor)
                .anyMatch(i -> i == interceptor);
    }

    @AfterEach
    void clearTauriMode() {
        System.clearProperty(TAURI_MODE);
    }

    @Test
    void aServerRegistersTheGate() {
        new AccountLinkWebMvcConfig(interceptor).addInterceptors(registry);

        assertThat(gateRegistered()).isTrue();
    }

    @Test
    void aDesktopBundleRegistersNothing() {
        System.setProperty(TAURI_MODE, "true");

        new AccountLinkWebMvcConfig(interceptor).addInterceptors(registry);

        assertThat(gateRegistered()).isFalse();
    }

    /** A server can present a desktop-looking client, so only the build property counts. */
    @Test
    void anUnparseableTauriModeIsNotDesktop() {
        System.setProperty(TAURI_MODE, "Client-Browser");

        new AccountLinkWebMvcConfig(interceptor).addInterceptors(registry);

        assertThat(gateRegistered()).isTrue();
    }
}
