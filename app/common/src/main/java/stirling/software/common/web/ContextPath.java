package stirling.software.common.web;

import org.eclipse.microprofile.config.ConfigProvider;

/** The runtime context path from server.servlet.context-path (SYSTEM_ROOTURIPATH); "" for root. */
public final class ContextPath {

    private static volatile String prefix;

    private ContextPath() {}

    public static String get() {
        String p = prefix;
        if (p == null) {
            String raw =
                    ConfigProvider.getConfig()
                            .getOptionalValue("server.servlet.context-path", String.class)
                            .orElse("/");
            prefix = p = normalize(raw);
        }
        return p;
    }

    static String normalize(String raw) {
        String p = raw == null ? "" : raw.trim();
        while (p.endsWith("/")) {
            p = p.substring(0, p.length() - 1);
        }
        if (!p.isEmpty() && !p.startsWith("/")) {
            p = "/" + p;
        }
        return p;
    }

    // Test hook
    static void reset() {
        prefix = null;
    }
}
