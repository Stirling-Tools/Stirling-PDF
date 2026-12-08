package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Locale;

import org.junit.jupiter.api.Test;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.web.RequestLocale;

class LocaleConfigurationTest {

    @Test
    void localeChangeInterceptorUsesLangParam() throws Exception {
        LocaleConfiguration config = createConfig(null);
        HttpServletRequest request = mock(HttpServletRequest.class);
        HttpSession session = mock(HttpSession.class);
        when(request.getParameter("lang")).thenReturn("de_DE");
        when(request.getSession(true)).thenReturn(session);

        assertTrue(
                config.localeChangeInterceptor()
                        .preHandle(request, mock(HttpServletResponse.class), new Object()));
        verify(session).setAttribute(RequestLocale.SESSION_ATTRIBUTE, Locale.GERMANY);
    }

    @Test
    void localeResolverDefaultsToUSWhenNoLocaleConfigured() {
        assertEquals(Locale.US, createConfig(null).defaultLocale());
    }

    @Test
    void localeResolverDefaultsToUSWhenEmptyLocale() {
        assertEquals(Locale.US, createConfig("").defaultLocale());
    }

    @Test
    void localeResolverAcceptsValidLocale() {
        assertEquals(Locale.GERMANY, createConfig("de-DE").defaultLocale());
    }

    @Test
    void localeResolverHandlesUnderscoreLocale() {
        assertNotNull(createConfig("fr_FR").defaultLocale());
    }

    @Test
    void localeResolverFallsBackForInvalidLocale() {
        // An invalid tag that doesn't round-trip
        assertEquals(Locale.US, createConfig("invalid!!locale").defaultLocale());
    }

    @Test
    void localeChangeInterceptorIsNotNull() {
        LocaleConfiguration config = createConfig("en-US");
        assertNotNull(config.localeChangeInterceptor());
    }

    @Test
    void localeResolverHandlesJapaneseLocale() {
        assertEquals(Locale.JAPAN, createConfig("ja-JP").defaultLocale());
    }

    private LocaleConfiguration createConfig(String locale) {
        ApplicationProperties props = new ApplicationProperties();
        ApplicationProperties.System system = new ApplicationProperties.System();
        system.setDefaultLocale(locale);
        props.setSystem(system);
        return new LocaleConfiguration(props);
    }
}
