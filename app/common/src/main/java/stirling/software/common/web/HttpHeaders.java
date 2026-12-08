package stirling.software.common.web;

import java.net.URI;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.AbstractMap;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/** Case-insensitive, insertion-ordered HTTP header map with typed accessors. */
public class HttpHeaders extends AbstractMap<String, List<String>>
        implements MultiValueMap<String, String> {

    public static final String ACCEPT = "Accept";
    public static final String ACCEPT_ENCODING = "Accept-Encoding";
    public static final String ACCEPT_LANGUAGE = "Accept-Language";
    public static final String ACCEPT_RANGES = "Accept-Ranges";
    public static final String ACCESS_CONTROL_ALLOW_ORIGIN = "Access-Control-Allow-Origin";
    public static final String ACCESS_CONTROL_EXPOSE_HEADERS = "Access-Control-Expose-Headers";
    public static final String AUTHORIZATION = "Authorization";
    public static final String CACHE_CONTROL = "Cache-Control";
    public static final String CONNECTION = "Connection";
    public static final String CONTENT_DISPOSITION = "Content-Disposition";
    public static final String CONTENT_ENCODING = "Content-Encoding";
    public static final String CONTENT_LENGTH = "Content-Length";
    public static final String CONTENT_RANGE = "Content-Range";
    public static final String CONTENT_SECURITY_POLICY = "Content-Security-Policy";
    public static final String CONTENT_TYPE = "Content-Type";
    public static final String COOKIE = "Cookie";
    public static final String DATE = "Date";
    public static final String ETAG = "ETag";
    public static final String EXPIRES = "Expires";
    public static final String HOST = "Host";
    public static final String IF_MODIFIED_SINCE = "If-Modified-Since";
    public static final String IF_NONE_MATCH = "If-None-Match";
    public static final String LAST_MODIFIED = "Last-Modified";
    public static final String LOCATION = "Location";
    public static final String ORIGIN = "Origin";
    public static final String PRAGMA = "Pragma";
    public static final String RANGE = "Range";
    public static final String REFERER = "Referer";
    public static final String RETRY_AFTER = "Retry-After";
    public static final String SET_COOKIE = "Set-Cookie";
    public static final String USER_AGENT = "User-Agent";
    public static final String VARY = "Vary";
    public static final String WWW_AUTHENTICATE = "WWW-Authenticate";

    public static final HttpHeaders EMPTY = readOnly(new HttpHeaders());

    private static final DateTimeFormatter HTTP_DATE =
            DateTimeFormatter.RFC_1123_DATE_TIME.withZone(ZoneOffset.UTC);

    /** Lower-cased name to the entry holding the name as first written. */
    private final Map<String, Map.Entry<String, List<String>>> entries;

    private final boolean readOnly;

    public HttpHeaders() {
        this(new LinkedHashMap<>(), false);
    }

    public HttpHeaders(Map<String, List<String>> other) {
        this();
        other.forEach((k, v) -> addAll(k, v == null ? List.of() : v));
    }

    private HttpHeaders(Map<String, Map.Entry<String, List<String>>> entries, boolean readOnly) {
        this.entries = entries;
        this.readOnly = readOnly;
    }

    public static HttpHeaders readOnly(HttpHeaders headers) {
        return new HttpHeaders(headers.entries, true);
    }

    private static String key(Object name) {
        return String.valueOf(name).toLowerCase(Locale.ROOT);
    }

    private void checkWritable() {
        if (readOnly) {
            throw new UnsupportedOperationException("Read-only headers");
        }
    }

    @Override
    public Set<Map.Entry<String, List<String>>> entrySet() {
        Set<Map.Entry<String, List<String>>> out = new java.util.LinkedHashSet<>();
        for (Map.Entry<String, List<String>> e : entries.values()) {
            out.add(Map.entry(e.getKey(), e.getValue()));
        }
        return Collections.unmodifiableSet(out);
    }

    @Override
    public List<String> get(Object name) {
        Map.Entry<String, List<String>> e = entries.get(key(name));
        return e == null ? null : e.getValue();
    }

    @Override
    public boolean containsKey(Object name) {
        return entries.containsKey(key(name));
    }

    public boolean containsHeader(String name) {
        return containsKey(name);
    }

    @Override
    public List<String> put(String name, List<String> values) {
        checkWritable();
        Map.Entry<String, List<String>> previous =
                entries.put(key(name), new SimpleEntry<>(name, new ArrayList<>(values)));
        return previous == null ? null : previous.getValue();
    }

    @Override
    public List<String> remove(Object name) {
        checkWritable();
        Map.Entry<String, List<String>> previous = entries.remove(key(name));
        return previous == null ? null : previous.getValue();
    }

    @Override
    public void clear() {
        checkWritable();
        entries.clear();
    }

    @Override
    public int size() {
        return entries.size();
    }

    @Override
    public String getFirst(String name) {
        List<String> values = get(name);
        return values == null || values.isEmpty() ? null : values.get(0);
    }

    @Override
    public void add(String name, String value) {
        checkWritable();
        entries.computeIfAbsent(key(name), k -> new SimpleEntry<>(name, new ArrayList<>(1)))
                .getValue()
                .add(value);
    }

    @Override
    public void addAll(String name, List<? extends String> values) {
        for (String value : values) {
            add(name, value);
        }
    }

    @Override
    public void set(String name, String value) {
        List<String> values = new ArrayList<>(1);
        values.add(value);
        put(name, values);
    }

    public void setContentType(MediaType mediaType) {
        if (mediaType == null) {
            remove(CONTENT_TYPE);
        } else {
            set(CONTENT_TYPE, mediaType.toString());
        }
    }

    public MediaType getContentType() {
        String value = getFirst(CONTENT_TYPE);
        return value == null || value.isBlank() ? null : MediaType.parseMediaType(value);
    }

    public void setContentLength(long length) {
        set(CONTENT_LENGTH, Long.toString(length));
    }

    public long getContentLength() {
        String value = getFirst(CONTENT_LENGTH);
        return value == null ? -1 : Long.parseLong(value.trim());
    }

    public void setContentDisposition(ContentDisposition disposition) {
        set(CONTENT_DISPOSITION, disposition.toString());
    }

    public ContentDisposition getContentDisposition() {
        String value = getFirst(CONTENT_DISPOSITION);
        return value == null ? ContentDisposition.empty() : ContentDisposition.parse(value);
    }

    public void setContentDispositionFormData(String name, String filename) {
        ContentDisposition.Builder builder = ContentDisposition.formData().name(name);
        if (filename != null && !filename.isEmpty()) {
            builder.filename(filename);
        }
        setContentDisposition(builder.build());
    }

    public void setLocation(URI location) {
        set(LOCATION, location.toASCIIString());
    }

    public URI getLocation() {
        String value = getFirst(LOCATION);
        return value == null ? null : URI.create(value);
    }

    public void setBearerAuth(String token) {
        set(AUTHORIZATION, "Bearer " + token);
    }

    public void setBasicAuth(String username, String password) {
        String raw = username + ":" + password;
        set(
                AUTHORIZATION,
                "Basic "
                        + java.util.Base64.getEncoder()
                                .encodeToString(
                                        raw.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    public void setCacheControl(String cacheControl) {
        set(CACHE_CONTROL, cacheControl);
    }

    public String getCacheControl() {
        List<String> values = get(CACHE_CONTROL);
        return values == null ? null : String.join(", ", values);
    }

    public void setETag(String etag) {
        set(ETAG, etag.startsWith("\"") || etag.startsWith("W/") ? etag : "\"" + etag + "\"");
    }

    public String getETag() {
        return getFirst(ETAG);
    }

    public void setLastModified(long epochMillis) {
        set(LAST_MODIFIED, HTTP_DATE.format(Instant.ofEpochMilli(epochMillis)));
    }

    public void setLastModified(Instant instant) {
        set(LAST_MODIFIED, HTTP_DATE.format(instant));
    }

    public void setLastModified(ZonedDateTime time) {
        set(LAST_MODIFIED, HTTP_DATE.format(time));
    }

    public void setExpires(long epochMillis) {
        set(EXPIRES, HTTP_DATE.format(Instant.ofEpochMilli(epochMillis)));
    }

    public void setPragma(String pragma) {
        set(PRAGMA, pragma);
    }

    public void setAccessControlExposeHeaders(List<String> headers) {
        set(ACCESS_CONTROL_EXPOSE_HEADERS, String.join(", ", headers));
    }

    public void setAccept(List<MediaType> mediaTypes) {
        set(ACCEPT, mediaTypes.stream().map(MediaType::toString).collect(Collectors.joining(", ")));
    }

    public List<String> getValuesAsList(String name) {
        List<String> out = new ArrayList<>();
        Collection<String> values = get(name);
        if (values != null) {
            for (String v : values) {
                for (String token : v.split(",")) {
                    if (!token.isBlank()) {
                        out.add(token.trim());
                    }
                }
            }
        }
        return out;
    }

    @Override
    public String toString() {
        StringBuilder sb = new StringBuilder("[");
        boolean first = true;
        for (Map.Entry<String, List<String>> e : entrySet()) {
            if (!first) {
                sb.append(", ");
            }
            first = false;
            sb.append(e.getKey()).append(':');
            List<String> v = e.getValue();
            sb.append(v.size() == 1 ? "\"" + v.get(0) + "\"" : v.toString());
        }
        return sb.append(']').toString();
    }
}
