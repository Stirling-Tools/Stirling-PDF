package stirling.software.common.web;

import java.util.Locale;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;

/** Spring's SessionLocaleResolver: the session's {@code ?lang=} choice, else the app default. */
public final class RequestLocale {

    public static final String SESSION_ATTRIBUTE =
            "org.springframework.web.servlet.i18n.SessionLocaleResolver.LOCALE";

    private static volatile Locale defaultLocale;

    private RequestLocale() {}

    public static void setDefaultLocale(Locale locale) {
        defaultLocale = locale;
    }

    public static Locale current() {
        ServletRequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        HttpServletRequest request = attributes == null ? null : attributes.getRequest();
        if (request == null) {
            return Locale.getDefault();
        }
        HttpSession session = request.getSession(false);
        if (session != null && session.getAttribute(SESSION_ATTRIBUTE) instanceof Locale locale) {
            return locale;
        }
        Locale fallback = defaultLocale;
        return fallback != null ? fallback : request.getLocale();
    }

    /** Spring's LocaleChangeInterceptor with param {@code lang}; bad tags are ignored. */
    public static void applyLangParam(HttpServletRequest request) {
        String lang = request.getParameter("lang");
        if (lang == null || lang.isBlank()) {
            return;
        }
        Locale locale = Locale.forLanguageTag(lang.replace('_', '-'));
        if (!locale.getLanguage().isEmpty()) {
            request.getSession(true).setAttribute(SESSION_ATTRIBUTE, locale);
        }
    }
}
