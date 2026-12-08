package stirling.software.common.i18n;

import java.text.MessageFormat;
import java.util.Locale;
import java.util.MissingResourceException;
import java.util.PropertyResourceBundle;
import java.util.ResourceBundle;

import jakarta.enterprise.context.ApplicationScoped;

/** Resolves codes from the {@code messages*.properties} bundles, like Spring Boot's default. */
@ApplicationScoped
public class MessageSource {

    private static final String BASENAME = "messages";
    private static final ResourceBundle.Control CONTROL = new Utf8Control();

    public String getMessage(String code, Object[] args, Locale locale) {
        String message = resolve(code, args, locale);
        if (message == null) {
            throw new NoSuchMessageException(code, locale);
        }
        return message;
    }

    public String getMessage(String code, Object[] args, String defaultMessage, Locale locale) {
        String message = resolve(code, args, locale);
        if (message != null) {
            return message;
        }
        return defaultMessage == null ? null : format(defaultMessage, args, locale);
    }

    private static String resolve(String code, Object[] args, Locale locale) {
        try {
            ResourceBundle bundle =
                    ResourceBundle.getBundle(
                            BASENAME,
                            locale == null ? Locale.ROOT : locale,
                            Thread.currentThread().getContextClassLoader(),
                            CONTROL);
            return bundle.containsKey(code) ? format(bundle.getString(code), args, locale) : null;
        } catch (MissingResourceException e) {
            return null;
        }
    }

    private static String format(String message, Object[] args, Locale locale) {
        if (args == null || args.length == 0) {
            return message;
        }
        return new MessageFormat(message, locale == null ? Locale.ROOT : locale).format(args);
    }

    // UTF-8 bundles with no fallback to the system locale, as Spring Boot configures it.
    private static final class Utf8Control extends ResourceBundle.Control {
        @Override
        public Locale getFallbackLocale(String baseName, Locale locale) {
            return null;
        }

        @Override
        public ResourceBundle newBundle(
                String baseName, Locale locale, String format, ClassLoader loader, boolean reload)
                throws java.io.IOException {
            if (!"java.properties".equals(format)) {
                return null;
            }
            String resource = toResourceName(toBundleName(baseName, locale), "properties");
            try (var in = loader.getResourceAsStream(resource)) {
                if (in == null) {
                    return null;
                }
                return new PropertyResourceBundle(
                        new java.io.InputStreamReader(in, java.nio.charset.StandardCharsets.UTF_8));
            }
        }
    }
}
