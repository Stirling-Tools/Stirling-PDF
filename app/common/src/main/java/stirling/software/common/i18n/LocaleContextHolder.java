package stirling.software.common.i18n;

import java.util.Locale;

import stirling.software.common.web.RequestLocale;

/** Locale of the current request, or the JVM default outside a request. */
public final class LocaleContextHolder {

    private LocaleContextHolder() {}

    public static Locale getLocale() {
        return RequestLocale.current();
    }
}
