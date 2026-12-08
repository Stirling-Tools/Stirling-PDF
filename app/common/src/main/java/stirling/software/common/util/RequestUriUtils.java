package stirling.software.common.util;

import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

public class RequestUriUtils {

    // Share tokens are 36-char lowercase UUIDs (UUID.randomUUID().toString()); match exactly
    private static final Pattern SHARE_LINK_PATTERN =
            Pattern.compile(
                    "^/share/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/?$");
    // Share-link download and its /metadata (not /accessed); token format as above
    private static final Pattern SHARE_LINK_API_PATTERN =
            Pattern.compile(
                    "^/api/v1/storage/share-links/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/metadata)?$");
    // The phone's two mobile-scanner calls, matched exactly so only a bare session id passes
    private static final Pattern MOBILE_SCANNER_PHONE_PATTERN =
            Pattern.compile("^/api/v1/mobile-scanner/(validate-session|upload)/[A-Za-z0-9-]+$");
    // Invite tokens are 36-char lowercase UUIDs (UUID.randomUUID().toString()); match exactly
    private static final Pattern INVITE_LINK_PATTERN =
            Pattern.compile(
                    "^/invite/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/?$");

    public static boolean isStaticResource(String requestURI) {
        return isStaticResource("", requestURI);
    }

    public static boolean isStaticResource(String contextPath, String requestURI) {
        String normalizedUri = normalizeUriOrNull(contextPath, requestURI);
        if (normalizedUri == null) {
            return false;
        }

        // API routes are never static except for the public status endpoint
        if (normalizedUri.startsWith("/api/")) {
            return normalizedUri.startsWith("/api/v1/info/status");
        }

        // Well-known static asset directories (backend + React build artifacts)
        if (normalizedUri.startsWith("/css/")
                || normalizedUri.startsWith("/fonts/")
                || normalizedUri.startsWith("/js/")
                || normalizedUri.startsWith("/images/")
                || normalizedUri.startsWith("/public/")
                || normalizedUri.startsWith("/pdfjs/")
                || normalizedUri.startsWith("/pdfium/")
                || normalizedUri.startsWith("/assets/")
                || normalizedUri.startsWith("/locales/")
                || normalizedUri.startsWith("/Login/")
                || normalizedUri.startsWith("/samples/")
                || normalizedUri.startsWith("/modern-logo/")
                || normalizedUri.startsWith("/og_images/")) {
            return true;
        }

        // Specific static files bundled with the frontend
        if ("/robots.txt".equals(normalizedUri)
                || "/favicon.ico".equals(normalizedUri)
                || "/manifest.json".equals(normalizedUri)
                || "/site.webmanifest".equals(normalizedUri)
                || "/index.html".equals(normalizedUri)) {
            return true;
        }

        // Login/error pages remain public
        if (normalizedUri.startsWith("/login") || normalizedUri.startsWith("/error")) {
            return true;
        }

        // Mobile pages reached by scanning a QR code (peer-to-peer, no backend auth
        // needed): /mobile-scanner uploads photos, /mobile-sign draws a signature.
        if (normalizedUri.startsWith("/mobile-scanner")
                || normalizedUri.startsWith("/mobile-sign")) {
            return true;
        }

        // Admin portal SPA shell (mounted at /processor — must match the frontend
        // PORTAL_BASENAME). Served publicly like the editor root so a direct nav /
        // refresh to /processor loads the app (the JWT lives in localStorage, not a
        // cookie, so the server can't authenticate the navigation itself). The
        // portal gates access via its own auth gate + RequirePortalAccess, and its
        // data APIs stay protected, so serving the shell pre-auth is safe.
        if ("/processor".equals(normalizedUri) || normalizedUri.startsWith("/processor/")) {
            return true;
        }

        // Treat common static file extensions as static resources
        return normalizedUri.endsWith(".svg")
                || normalizedUri.endsWith(".png")
                || normalizedUri.endsWith(".ico")
                || normalizedUri.endsWith(".txt")
                || normalizedUri.endsWith(".webmanifest")
                || normalizedUri.endsWith(".js")
                || normalizedUri.endsWith(".css")
                || normalizedUri.endsWith(".mjs")
                || normalizedUri.endsWith(".html")
                || normalizedUri.endsWith(".toml")
                || normalizedUri.endsWith(".wasm");
    }

    public static boolean isFrontendRoute(String contextPath, String requestURI) {
        String normalizedUri = normalizeUriOrNull(contextPath, requestURI);
        if (normalizedUri == null) {
            return false;
        }

        // APIs are never treated as frontend routes
        if (normalizedUri.startsWith("/api/")) {
            return false;
        }

        // Blocklist of backend/non-frontend paths that should still go through filters.
        //
        // `/files` was historically a backend route; it is now a frontend route
        // owned by HomePage / FileManagerView. Direct-nav or refresh on /files
        // (or /files/<folder-uuid>) was returning the Spring auth filter's 401
        // JSON instead of serving index.html, so the SPA never got a chance to
        // mount and the user saw a raw error response. There are no `/files`
        // backend mappings at the servlet root - the real storage endpoints
        // live under `/api/v1/storage/files`, which is filtered out a few lines
        // up by the `startsWith("/api/")` guard.
        String[] backendOnlyPrefixes = {
            "/register",
            "/pipeline",
            "/pdfjs",
            "/fonts",
            "/images",
            "/css",
            "/js",
            "/swagger",
            "/v1/api-docs",
            "/actuator"
        };

        for (String prefix : backendOnlyPrefixes) {
            if (normalizedUri.equals(prefix) || normalizedUri.startsWith(prefix + "/")) {
                return false;
            }
        }

        if (normalizedUri.isBlank()) {
            return false;
        }

        // Allow root and any extensionless path (React Router will handle these)
        return !normalizedUri.contains(".");
    }

    public static boolean isTrackableResource(String requestURI) {
        return isTrackableResource("", requestURI);
    }

    public static boolean isTrackableResource(String contextPath, String requestURI) {
        return !(requestURI.startsWith("/js")
                || requestURI.startsWith("/v1/api-docs")
                || requestURI.endsWith("robots.txt")
                || requestURI.startsWith("/images")
                || requestURI.endsWith(".png")
                || requestURI.endsWith(".ico")
                || requestURI.endsWith(".css")
                || requestURI.endsWith(".txt")
                || requestURI.endsWith(".map")
                || requestURI.endsWith(".svg")
                || requestURI.endsWith("popularity.txt")
                || requestURI.endsWith(".js")
                || requestURI.endsWith(".toml")
                || requestURI.endsWith(".wasm")
                || requestURI.contains("swagger")
                || requestURI.startsWith("/api/v1/info")
                || requestURI.startsWith("/site.webmanifest")
                || requestURI.startsWith("/fonts")
                || requestURI.startsWith("/pdfjs")
                || requestURI.startsWith("/pdfium"));
    }

    /**
     * Checks if the request URI is a public authentication endpoint that doesn't require
     * authentication. This includes login, signup, OAuth callbacks, and public config endpoints.
     *
     * @param requestURI The full request URI
     * @param contextPath The servlet context path
     * @return true if the endpoint is public and doesn't require authentication
     */
    public static boolean isPublicAuthEndpoint(String requestURI, String contextPath) {
        String trimmedUri = normalizeUriOrNull(contextPath, requestURI);
        if (trimmedUri == null) {
            return false;
        }

        // Public auth endpoints that don't require authentication
        return trimmedUri.startsWith("/login")
                || trimmedUri.startsWith("/auth/")
                || trimmedUri.startsWith("/oauth2")
                || trimmedUri.startsWith("/saml2")
                || trimmedUri.contains("/login/oauth2/code/") // Spring Security OAuth2 callback
                || trimmedUri.contains("/oauth2/authorization/") // OAuth2 authorization endpoint
                || trimmedUri.startsWith("/api/v1/auth/login")
                || trimmedUri.startsWith("/api/v1/auth/refresh")
                || trimmedUri.startsWith("/api/v1/auth/logout")
                || trimmedUri.startsWith(
                        "/api/v1/proprietary/ui-data/login") // Login page config (SSO providers +
                // enableLogin)
                || trimmedUri.startsWith(
                        "/api/v1/ui-data/footer-info") // Public footer configuration
                || trimmedUri.startsWith("/api/v1/invite/validate")
                || trimmedUri.startsWith("/api/v1/invite/accept")
                // Built-in MCP authorization server: clients arrive with no credentials.
                || trimmedUri.startsWith("/.well-known/oauth-authorization-server")
                || trimmedUri.startsWith("/.well-known/openid-configuration")
                || trimmedUri.startsWith("/.well-known/jwks.json")
                || trimmedUri.startsWith("/api/v1/mcp/oauth/register")
                || trimmedUri.startsWith("/api/v1/mcp/oauth/token")
                // MCP upload links: the one-time link in the path is the credential.
                || trimmedUri.startsWith("/api/v1/mcp/uploads/")
                // Health Endpoints
                || trimmedUri.startsWith("/actuator/health")
                || trimmedUri.startsWith("/health")
                || trimmedUri.startsWith("/healthz")
                || trimmedUri.startsWith("/liveness")
                || trimmedUri.startsWith("/readiness")
                // The phone that scans the QR code has no credentials
                || MOBILE_SCANNER_PHONE_PATTERN.matcher(trimmedUri).matches()
                || trimmedUri.startsWith("/api/v1/webhooks/")
                || trimmedUri.startsWith("/api/v1/connected-accounts/callback/")
                || trimmedUri.startsWith("/v1/api-docs")
                // Workflow participant endpoints - access controlled by share tokens, not login
                || trimmedUri.startsWith("/api/v1/workflow/participant/")
                // Share-link SPA bootstrap; data APIs remain protected
                || SHARE_LINK_PATTERN.matcher(trimmedUri).matches()
                // Share-link download and metadata; the controller still demands login unless the
                // link is public
                || SHARE_LINK_API_PATTERN.matcher(trimmedUri).matches()
                // Invite-accept SPA bootstrap; data APIs remain protected
                || INVITE_LINK_PATTERN.matcher(trimmedUri).matches();
    }

    /**
     * Share-link download or metadata, which serve public links anonymously and private ones signed
     * in.
     */
    public static boolean isShareLinkRead(String requestURI, String contextPath) {
        String normalizedUri = normalizeUriOrNull(contextPath, requestURI);
        return normalizedUri != null && SHARE_LINK_API_PATTERN.matcher(normalizedUri).matches();
    }

    public static String normalizeUri(String contextPath, String requestURI) {
        String decodedUri = uriDecode(requestURI);
        if (contextPath != null && !contextPath.isBlank()) {
            String decodedContextPath = uriDecode(contextPath);
            if (decodedUri.startsWith(decodedContextPath)) {
                return decodedUri.substring(decodedContextPath.length());
            }
        }
        return decodedUri;
    }

    public static boolean isApiRequest(String contextPath, String requestURI) {
        String normalizedUri = normalizeUriOrNull(contextPath, requestURI);
        return normalizedUri == null || normalizedUri.startsWith("/api/");
    }

    private static String normalizeUriOrNull(String contextPath, String requestURI) {
        if (requestURI == null) {
            return null;
        }
        try {
            return normalizeUri(contextPath, requestURI);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /**
     * Percent-decodes UTF-8 like Spring's UriUtils.decode: '+' stays literal, bad escapes throw.
     */
    static String uriDecode(String source) {
        if (source.indexOf('%') < 0) {
            return source;
        }
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream(source.length());
        for (int i = 0; i < source.length(); i++) {
            char ch = source.charAt(i);
            if (ch == '%') {
                if (i + 2 >= source.length()) {
                    throw new IllegalArgumentException(
                            "Invalid encoded sequence \"" + source + "\"");
                }
                int hi = Character.digit(source.charAt(i + 1), 16);
                int lo = Character.digit(source.charAt(i + 2), 16);
                if (hi < 0 || lo < 0) {
                    throw new IllegalArgumentException(
                            "Invalid encoded sequence \"" + source + "\"");
                }
                out.write((hi << 4) + lo);
                i += 2;
            } else {
                byte[] bytes = String.valueOf(ch).getBytes(StandardCharsets.UTF_8);
                if (Character.isHighSurrogate(ch) && i + 1 < source.length()) {
                    bytes = source.substring(i, i + 2).getBytes(StandardCharsets.UTF_8);
                    i++;
                }
                out.write(bytes, 0, bytes.length);
            }
        }
        return out.toString(StandardCharsets.UTF_8);
    }
}
