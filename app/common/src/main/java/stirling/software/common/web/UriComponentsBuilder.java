package stirling.software.common.web;

import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Small builder for URIs: scheme, host, port, path segments and query parameters. */
public class UriComponentsBuilder {

    private static final Pattern VARIABLE = Pattern.compile("\\{([^}/]+)}");

    protected String scheme;
    protected String host;
    protected int port = -1;
    protected StringBuilder path = new StringBuilder();
    protected final LinkedMultiValueMap<String, String> query = new LinkedMultiValueMap<>();
    protected String fragment;

    protected UriComponentsBuilder() {}

    public static UriComponentsBuilder newInstance() {
        return new UriComponentsBuilder();
    }

    public static UriComponentsBuilder fromUri(URI uri) {
        UriComponentsBuilder b = new UriComponentsBuilder();
        b.scheme = uri.getScheme();
        b.host = uri.getHost();
        b.port = uri.getPort();
        if (uri.getRawPath() != null) b.path.append(uri.getRawPath());
        if (uri.getRawQuery() != null) {
            for (String pair : uri.getRawQuery().split("&")) {
                if (pair.isEmpty()) continue;
                int eq = pair.indexOf('=');
                String k = decode(eq < 0 ? pair : pair.substring(0, eq));
                b.query.add(k, eq < 0 ? null : decode(pair.substring(eq + 1)));
            }
        }
        b.fragment = uri.getFragment();
        return b;
    }

    public static UriComponentsBuilder fromUriString(String uri) {
        return fromUri(URI.create(uri));
    }

    public static UriComponentsBuilder fromHttpUrl(String url) {
        return fromUriString(url);
    }

    public static UriComponentsBuilder fromPath(String path) {
        return new UriComponentsBuilder().path(path);
    }

    private static String decode(String s) {
        return URLDecoder.decode(s, StandardCharsets.UTF_8);
    }

    public UriComponentsBuilder scheme(String scheme) {
        this.scheme = scheme;
        return this;
    }

    public UriComponentsBuilder host(String host) {
        this.host = host;
        return this;
    }

    public UriComponentsBuilder port(int port) {
        this.port = port;
        return this;
    }

    /** Appends to the path, joining with a single slash. */
    public UriComponentsBuilder path(String segment) {
        if (segment == null || segment.isEmpty()) return this;
        boolean endsSlash = path.length() > 0 && path.charAt(path.length() - 1) == '/';
        boolean startsSlash = segment.startsWith("/");
        if (endsSlash && startsSlash) {
            path.append(segment, 1, segment.length());
        } else if (!endsSlash && !startsSlash && path.length() > 0) {
            path.append('/').append(segment);
        } else {
            path.append(segment);
        }
        return this;
    }

    public UriComponentsBuilder replacePath(String newPath) {
        path = new StringBuilder(newPath == null ? "" : newPath);
        return this;
    }

    public UriComponentsBuilder pathSegment(String... segments) {
        for (String s : segments)
            path("/" + URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20"));
        return this;
    }

    public UriComponentsBuilder queryParam(String name, Object... values) {
        if (values == null || values.length == 0) {
            query.add(name, null);
        } else {
            for (Object v : values) query.add(name, v == null ? null : String.valueOf(v));
        }
        return this;
    }

    public UriComponentsBuilder replaceQueryParam(String name, Object... values) {
        query.remove(name);
        return values == null || values.length == 0 ? this : queryParam(name, values);
    }

    public UriComponentsBuilder fragment(String fragment) {
        this.fragment = fragment;
        return this;
    }

    public UriComponents build() {
        return new UriComponents(scheme, host, port, path.toString(), query, fragment);
    }

    public UriComponents buildAndExpand(Object... values) {
        return build().expand(values);
    }

    public UriComponents buildAndExpand(Map<String, ?> values) {
        return build().expand(values);
    }

    public String toUriString() {
        return build().toUriString();
    }

    /** Built URI parts; query values are encoded on output. */
    public static final class UriComponents {
        private final String scheme;
        private final String host;
        private final int port;
        private final String path;
        private final LinkedMultiValueMap<String, String> query;
        private final String fragment;

        UriComponents(
                String scheme,
                String host,
                int port,
                String path,
                LinkedMultiValueMap<String, String> query,
                String fragment) {
            this.scheme = scheme;
            this.host = host;
            this.port = port;
            this.path = path;
            this.query = new LinkedMultiValueMap<>(query);
            this.fragment = fragment;
        }

        public UriComponents expand(Object... values) {
            Matcher m = VARIABLE.matcher(path);
            StringBuilder out = new StringBuilder();
            int i = 0;
            while (m.find()) {
                Object v = i < values.length ? values[i++] : "";
                m.appendReplacement(
                        out, Matcher.quoteReplacement(encodeSegment(String.valueOf(v))));
            }
            m.appendTail(out);
            return new UriComponents(scheme, host, port, out.toString(), query, fragment);
        }

        public UriComponents expand(Map<String, ?> values) {
            Matcher m = VARIABLE.matcher(path);
            StringBuilder out = new StringBuilder();
            while (m.find()) {
                Object v = values.get(m.group(1));
                m.appendReplacement(
                        out, Matcher.quoteReplacement(encodeSegment(String.valueOf(v))));
            }
            m.appendTail(out);
            return new UriComponents(scheme, host, port, out.toString(), query, fragment);
        }

        private static String encodeSegment(String s) {
            return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
        }

        public String getScheme() {
            return scheme;
        }

        public String getHost() {
            return host;
        }

        public int getPort() {
            return port;
        }

        public String getPath() {
            return path;
        }

        public MultiValueMap<String, String> getQueryParams() {
            return query;
        }

        public String toUriString() {
            StringBuilder sb = new StringBuilder();
            if (scheme != null) sb.append(scheme).append(':');
            if (host != null) {
                sb.append("//").append(host);
                if (port != -1) sb.append(':').append(port);
            }
            sb.append(path);
            if (!query.isEmpty()) {
                List<String> pairs = new ArrayList<>();
                query.forEach(
                        (k, vs) -> {
                            for (String v : vs) {
                                String key = URLEncoder.encode(k, StandardCharsets.UTF_8);
                                pairs.add(
                                        v == null
                                                ? key
                                                : key
                                                        + "="
                                                        + URLEncoder.encode(
                                                                v, StandardCharsets.UTF_8));
                            }
                        });
                sb.append('?').append(String.join("&", pairs));
            }
            if (fragment != null) sb.append('#').append(fragment);
            return sb.toString();
        }

        public URI toUri() {
            return URI.create(toUriString());
        }

        @Override
        public String toString() {
            return toUriString();
        }
    }
}
