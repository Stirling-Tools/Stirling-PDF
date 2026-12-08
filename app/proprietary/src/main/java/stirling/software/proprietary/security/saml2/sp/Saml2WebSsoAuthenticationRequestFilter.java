package stirling.software.proprietary.security.saml2.sp;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Spring's request filter: build the AuthnRequest, store it, auto-POST it to the IdP. */
public class Saml2WebSsoAuthenticationRequestFilter implements Filter {

    private static final SecureRandom RANDOM = new SecureRandom();

    private final OpenSaml5AuthenticationRequestResolver resolver;
    private final Saml2AuthenticationRequestRepository<Saml2PostAuthenticationRequest> repository;

    public Saml2WebSsoAuthenticationRequestFilter(
            OpenSaml5AuthenticationRequestResolver resolver,
            Saml2AuthenticationRequestRepository<Saml2PostAuthenticationRequest> repository) {
        this.resolver = resolver;
        this.repository = repository;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        Saml2PostAuthenticationRequest authenticationRequest = resolver.resolve(request);
        if (authenticationRequest == null) {
            chain.doFilter(request, response);
            return;
        }
        repository.saveAuthenticationRequest(authenticationRequest, request, response);
        Map<String, String> params = new LinkedHashMap<>();
        params.put("SAMLRequest", authenticationRequest.getSamlRequest());
        String relayState = authenticationRequest.getRelayState();
        if (relayState != null && !relayState.isBlank()) {
            params.put("RelayState", relayState);
        }
        sendFormPost(response, authenticationRequest.getAuthenticationRequestUri(), params);
    }

    /** Spring's FormPostRedirectStrategy: nonce-guarded auto-submitting form. */
    static void sendFormPost(
            HttpServletResponse response, String location, Map<String, String> params)
            throws IOException {
        byte[] bytes = new byte[96];
        RANDOM.nextBytes(bytes);
        String nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String action = location;
        int query = action.indexOf('?');
        if (query >= 0) {
            action = action.substring(0, query);
        }
        StringBuilder html = new StringBuilder();
        html.append("<!DOCTYPE html>\n<html>\n  <head>\n    <meta charset=\"utf-8\">\n")
                .append(
                        "    <meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'nonce-")
                .append(nonce)
                .append("'\">\n  </head>\n  <body>\n    <noscript>\n      <p>\n")
                .append(
                        "        <strong>Note:</strong> Since your browser does not support JavaScript,\n")
                .append("        you must press the Continue button once to proceed.\n      </p>\n")
                .append("    </noscript>\n    <form id=\"redirect-form\" method=\"POST\" action=\"")
                .append(escape(action))
                .append("\">\n");
        for (Map.Entry<String, String> param : params.entrySet()) {
            html.append("      <input type=\"hidden\" name=\"")
                    .append(escape(param.getKey()))
                    .append("\" value=\"")
                    .append(escape(param.getValue()))
                    .append("\"/>\n");
        }
        html.append("      <noscript>\n        <input type=\"submit\" value=\"Continue\"/>\n")
                .append("      </noscript>\n    </form>\n    <script nonce=\"")
                .append(nonce)
                .append("\">\n      document.getElementById(\"redirect-form\").submit();\n")
                .append("    </script>\n  </body>\n</html>");
        response.setStatus(HttpServletResponse.SC_OK);
        response.setContentType("text/html");
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setHeader("Content-Security-Policy", "script-src 'nonce-" + nonce + "'");
        response.getWriter().write(html.toString());
        response.getWriter().flush();
    }

    static String escape(String value) {
        if (value == null) {
            return "";
        }
        StringBuilder out = new StringBuilder(value.length());
        for (char c : value.toCharArray()) {
            switch (c) {
                case '<' -> out.append("&lt;");
                case '>' -> out.append("&gt;");
                case '"' -> out.append("&quot;");
                case '\'' -> out.append("&#39;");
                case '&' -> out.append("&amp;");
                default -> out.append(c);
            }
        }
        return out.toString();
    }
}
