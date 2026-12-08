package stirling.software.proprietary.testsupport.forka.mvc;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpSession;

import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.MultipartFile;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;

/** Fluent request description, as Spring's MockHttpServletRequestBuilder. */
public class MockHttpServletRequestBuilder {

    final String method;
    final String path;
    final Map<String, List<String>> params = new LinkedHashMap<>();
    final Map<String, List<MultipartFile>> files = new LinkedHashMap<>();
    final Map<String, List<String>> headers = new LinkedHashMap<>();
    final Map<String, Object> attributes = new LinkedHashMap<>();
    final List<Cookie> cookies = new ArrayList<>();
    String contentType;
    byte[] content;
    Principal principal;
    HttpSession session;
    String remoteAddr;
    boolean multipart;

    MockHttpServletRequestBuilder(String method, String uri, Object... vars) {
        this.method = method;
        String expanded = uri;
        for (Object v : vars) {
            expanded =
                    expanded.replaceFirst(
                            "\\{[^}]*}",
                            java.util.regex.Matcher.quoteReplacement(String.valueOf(v)));
        }
        int q = expanded.indexOf('?');
        if (q >= 0) {
            for (String pair : expanded.substring(q + 1).split("&")) {
                if (pair.isEmpty()) {
                    continue;
                }
                int eq = pair.indexOf('=');
                String k = eq < 0 ? pair : pair.substring(0, eq);
                String v = eq < 0 ? "" : pair.substring(eq + 1);
                param(
                        URLDecoder.decode(k, StandardCharsets.UTF_8),
                        URLDecoder.decode(v, StandardCharsets.UTF_8));
            }
            expanded = expanded.substring(0, q);
        }
        this.path = expanded;
    }

    public MockHttpServletRequestBuilder param(String name, String... values) {
        List<String> list = params.computeIfAbsent(name, k -> new ArrayList<>());
        for (String v : values) {
            list.add(v);
        }
        return this;
    }

    public MockHttpServletRequestBuilder queryParam(String name, String... values) {
        return param(name, values);
    }

    public MockHttpServletRequestBuilder header(String name, Object... values) {
        List<String> list = headers.computeIfAbsent(name, k -> new ArrayList<>());
        for (Object v : values) {
            list.add(String.valueOf(v));
        }
        if ("Content-Type".equalsIgnoreCase(name) && values.length > 0) {
            contentType = String.valueOf(values[0]);
        }
        return this;
    }

    public MockHttpServletRequestBuilder contentType(Object type) {
        this.contentType = String.valueOf(type);
        return this;
    }

    public MockHttpServletRequestBuilder accept(Object... types) {
        StringBuilder sb = new StringBuilder();
        for (Object t : types) {
            if (sb.length() > 0) {
                sb.append(", ");
            }
            sb.append(t);
        }
        return header("Accept", sb.toString());
    }

    public MockHttpServletRequestBuilder content(String body) {
        this.content = body.getBytes(StandardCharsets.UTF_8);
        return this;
    }

    public MockHttpServletRequestBuilder content(byte[] body) {
        this.content = body;
        return this;
    }

    public MockHttpServletRequestBuilder principal(Principal principal) {
        this.principal = principal;
        return this;
    }

    public MockHttpServletRequestBuilder session(HttpSession session) {
        this.session = session;
        return this;
    }

    public MockHttpServletRequestBuilder cookie(Cookie... values) {
        cookies.addAll(List.of(values));
        return this;
    }

    public MockHttpServletRequestBuilder requestAttr(String name, Object value) {
        attributes.put(name, value);
        return this;
    }

    public MockHttpServletRequestBuilder remoteAddress(String addr) {
        this.remoteAddr = addr;
        return this;
    }

    public MockHttpServletRequestBuilder file(MultipartFile file) {
        multipart = true;
        files.computeIfAbsent(file.getName(), k -> new ArrayList<>()).add(file);
        return this;
    }

    public MockHttpServletRequestBuilder file(String name, byte[] bytes) {
        return file(new InMemoryMultipartFile(name, "", null, bytes));
    }

    /** Builds the servlet request seen by filters and {@code @Context} parameters. */
    MockHttpServletRequest buildRequest() {
        MockHttpServletRequest r = new MockHttpServletRequest(method, path);
        params.forEach((k, v) -> r.addParameter(k, v.toArray(String[]::new)));
        headers.forEach((k, v) -> v.forEach(x -> r.addHeader(k, x)));
        attributes.forEach(r::setAttribute);
        if (contentType != null) {
            r.setContentType(contentType);
        } else if (multipart) {
            r.setContentType("multipart/form-data");
        }
        if (content != null) {
            r.setContent(content);
        }
        if (!cookies.isEmpty()) {
            r.setCookies(cookies.toArray(Cookie[]::new));
        }
        if (principal != null) {
            r.setUserPrincipal(principal);
        }
        if (session != null) {
            r.setSession(session);
        }
        if (remoteAddr != null) {
            r.setRemoteAddr(remoteAddr);
        }
        StringBuilder qs = new StringBuilder();
        if (!"POST".equals(method) || multipart) {
            params.forEach(
                    (k, vs) ->
                            vs.forEach(
                                    v -> {
                                        if (qs.length() > 0) {
                                            qs.append('&');
                                        }
                                        qs.append(k).append('=').append(v);
                                    }));
        }
        if (qs.length() > 0) {
            r.setQueryString(qs.toString());
        }
        return r;
    }
}
