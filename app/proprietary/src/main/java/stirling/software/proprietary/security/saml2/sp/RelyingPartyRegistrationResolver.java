package stirling.software.proprietary.security.saml2.sp;

import java.net.URI;
import java.util.HashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Spring's DefaultRelyingPartyRegistrationResolver: lookup by id plus URI placeholder expansion.
 */
public class RelyingPartyRegistrationResolver {

    private final RelyingPartyRegistrationRepository repository;

    public RelyingPartyRegistrationResolver(RelyingPartyRegistrationRepository repository) {
        this.repository = repository;
    }

    public RelyingPartyRegistration resolve(HttpServletRequest request, String registrationId) {
        if (registrationId == null) {
            return null;
        }
        RelyingPartyRegistration registration = repository.findByRegistrationId(registrationId);
        return registration == null ? null : resolvePlaceholders(request, registration);
    }

    public static RelyingPartyRegistration resolvePlaceholders(
            HttpServletRequest request, RelyingPartyRegistration registration) {
        Map<String, String> vars = variables(request, registration);
        String entityId = expand(registration.getEntityId(), vars);
        vars.put("relyingPartyEntityId", entityId);
        vars.put("entityId", entityId);
        return registration
                .mutate()
                .entityId(entityId)
                .assertionConsumerServiceLocation(
                        expand(registration.getAssertionConsumerServiceLocation(), vars))
                .singleLogoutServiceLocation(
                        expand(registration.getSingleLogoutServiceLocation(), vars))
                .singleLogoutServiceResponseLocation(
                        expand(registration.getSingleLogoutServiceResponseLocation(), vars))
                .build();
    }

    private static Map<String, String> variables(
            HttpServletRequest request, RelyingPartyRegistration registration) {
        URI full = URI.create(fullRequestUrl(request));
        String scheme = full.getScheme() == null ? "" : full.getScheme();
        String host = full.getHost() == null ? "" : full.getHost();
        String port = full.getPort() == -1 ? "" : ":" + full.getPort();
        String path = request.getContextPath() == null ? "" : request.getContextPath();
        Map<String, String> vars = new HashMap<>();
        vars.put("baseScheme", scheme);
        vars.put("baseHost", host);
        vars.put("basePort", port);
        vars.put("basePath", path);
        vars.put("baseUrl", scheme + "://" + host + port + path);
        vars.put("registrationId", registration.getRegistrationId());
        vars.put("relyingPartyEntityId", registration.getEntityId());
        vars.put("entityId", registration.getEntityId());
        vars.put("assertingPartyEntityId", registration.getAssertingPartyMetadata().getEntityId());
        return vars;
    }

    static String expand(String template, Map<String, String> vars) {
        if (template == null || template.indexOf('{') < 0) {
            return template;
        }
        StringBuilder out = new StringBuilder();
        int i = 0;
        while (i < template.length()) {
            int open = template.indexOf('{', i);
            int close = open < 0 ? -1 : template.indexOf('}', open);
            if (open < 0 || close < 0) {
                out.append(template, i, template.length());
                break;
            }
            out.append(template, i, open);
            String value = vars.get(template.substring(open + 1, close));
            out.append(value == null ? "" : value);
            i = close + 1;
        }
        return out.toString();
    }

    static String fullRequestUrl(HttpServletRequest request) {
        String scheme = request.getScheme();
        int port = request.getServerPort();
        StringBuilder url = new StringBuilder(scheme).append("://").append(request.getServerName());
        boolean defaultPort =
                ("http".equals(scheme) && port == 80) || ("https".equals(scheme) && port == 443);
        if (!defaultPort && port > 0) {
            url.append(':').append(port);
        }
        url.append(request.getRequestURI());
        return url.toString();
    }

    /** Last path segment after {@code prefix}, e.g. the id in {@code /login/saml2/sso/{id}}. */
    static String pathVariable(HttpServletRequest request, String prefix) {
        String path = request.getRequestURI();
        String context = request.getContextPath();
        if (context != null && !context.isEmpty() && path.startsWith(context)) {
            path = path.substring(context.length());
        }
        if (!path.startsWith(prefix)) {
            return null;
        }
        String id = path.substring(prefix.length());
        return id.isEmpty() || id.contains("/") ? null : id;
    }
}
