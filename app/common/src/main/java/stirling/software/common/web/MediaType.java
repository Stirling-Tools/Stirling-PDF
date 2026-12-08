package stirling.software.common.web;

import java.nio.charset.Charset;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * A MIME type with the constant names controllers already use. The {@code *_VALUE} strings are
 * compile-time constants, so they work inside {@code @Produces} and {@code @Consumes}.
 */
public final class MediaType {

    public static final String ALL_VALUE = "*/*";
    public static final String APPLICATION_FORM_URLENCODED_VALUE =
            "application/x-www-form-urlencoded";
    public static final String APPLICATION_JSON_VALUE = "application/json";
    public static final String APPLICATION_NDJSON_VALUE = "application/x-ndjson";
    public static final String APPLICATION_OCTET_STREAM_VALUE = "application/octet-stream";
    public static final String APPLICATION_PDF_VALUE = "application/pdf";
    public static final String APPLICATION_PROBLEM_JSON_VALUE = "application/problem+json";
    public static final String APPLICATION_XML_VALUE = "application/xml";
    public static final String IMAGE_GIF_VALUE = "image/gif";
    public static final String IMAGE_JPEG_VALUE = "image/jpeg";
    public static final String IMAGE_PNG_VALUE = "image/png";
    public static final String MULTIPART_FORM_DATA_VALUE = "multipart/form-data";
    public static final String TEXT_EVENT_STREAM_VALUE = "text/event-stream";
    public static final String TEXT_HTML_VALUE = "text/html";
    public static final String TEXT_MARKDOWN_VALUE = "text/markdown";
    public static final String TEXT_PLAIN_VALUE = "text/plain";
    public static final String TEXT_XML_VALUE = "text/xml";

    public static final MediaType ALL = valueOf(ALL_VALUE);
    public static final MediaType APPLICATION_FORM_URLENCODED =
            valueOf(APPLICATION_FORM_URLENCODED_VALUE);
    public static final MediaType APPLICATION_JSON = valueOf(APPLICATION_JSON_VALUE);
    public static final MediaType APPLICATION_NDJSON = valueOf(APPLICATION_NDJSON_VALUE);
    public static final MediaType APPLICATION_OCTET_STREAM =
            valueOf(APPLICATION_OCTET_STREAM_VALUE);
    public static final MediaType APPLICATION_PDF = valueOf(APPLICATION_PDF_VALUE);
    public static final MediaType APPLICATION_PROBLEM_JSON =
            valueOf(APPLICATION_PROBLEM_JSON_VALUE);
    public static final MediaType APPLICATION_XML = valueOf(APPLICATION_XML_VALUE);
    public static final MediaType IMAGE_GIF = valueOf(IMAGE_GIF_VALUE);
    public static final MediaType IMAGE_JPEG = valueOf(IMAGE_JPEG_VALUE);
    public static final MediaType IMAGE_PNG = valueOf(IMAGE_PNG_VALUE);
    public static final MediaType MULTIPART_FORM_DATA = valueOf(MULTIPART_FORM_DATA_VALUE);
    public static final MediaType TEXT_EVENT_STREAM = valueOf(TEXT_EVENT_STREAM_VALUE);
    public static final MediaType TEXT_HTML = valueOf(TEXT_HTML_VALUE);
    public static final MediaType TEXT_MARKDOWN = valueOf(TEXT_MARKDOWN_VALUE);
    public static final MediaType TEXT_PLAIN = valueOf(TEXT_PLAIN_VALUE);
    public static final MediaType TEXT_XML = valueOf(TEXT_XML_VALUE);

    private final String type;
    private final String subtype;
    private final Map<String, String> parameters;

    public MediaType(String type, String subtype) {
        this(type, subtype, Collections.emptyMap());
    }

    public MediaType(String type, String subtype, Charset charset) {
        this(type, subtype, Map.of("charset", charset.name()));
    }

    public MediaType(MediaType other, Charset charset) {
        this(other.type, other.subtype, withCharset(other.parameters, charset));
    }

    public MediaType(String type, String subtype, Map<String, String> parameters) {
        this.type = type.toLowerCase(Locale.ROOT);
        this.subtype = subtype.toLowerCase(Locale.ROOT);
        this.parameters = Collections.unmodifiableMap(new LinkedHashMap<>(parameters));
    }

    private static Map<String, String> withCharset(Map<String, String> params, Charset charset) {
        Map<String, String> copy = new LinkedHashMap<>(params);
        copy.put("charset", charset.name());
        return copy;
    }

    public static MediaType valueOf(String value) {
        return parseMediaType(value);
    }

    public static MediaType parseMediaType(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Media type must not be empty");
        }
        String[] parts = value.split(";");
        String full = parts[0].trim();
        if ("*".equals(full)) {
            full = ALL_VALUE;
        }
        int slash = full.indexOf('/');
        // A second '/' is not a token char (Spring rejected "not/a/media/type")
        if (slash <= 0 || slash == full.length() - 1 || full.indexOf('/', slash + 1) >= 0) {
            throw new IllegalArgumentException("Invalid media type \"" + value + "\"");
        }
        Map<String, String> params = new LinkedHashMap<>();
        for (int i = 1; i < parts.length; i++) {
            String p = parts[i].trim();
            int eq = p.indexOf('=');
            if (eq > 0) {
                String v = p.substring(eq + 1).trim();
                if (v.length() > 1 && v.startsWith("\"") && v.endsWith("\"")) {
                    v = v.substring(1, v.length() - 1);
                }
                params.put(p.substring(0, eq).trim().toLowerCase(Locale.ROOT), v);
            }
        }
        return new MediaType(full.substring(0, slash), full.substring(slash + 1), params);
    }

    public String getType() {
        return type;
    }

    public String getSubtype() {
        return subtype;
    }

    public Map<String, String> getParameters() {
        return parameters;
    }

    public String getParameter(String name) {
        return parameters.get(name.toLowerCase(Locale.ROOT));
    }

    public Charset getCharset() {
        String charset = getParameter("charset");
        return charset == null ? null : Charset.forName(charset);
    }

    public boolean isWildcardType() {
        return "*".equals(type);
    }

    public boolean isWildcardSubtype() {
        return "*".equals(subtype) || subtype.startsWith("*+");
    }

    /** Whether this type, possibly a wildcard, covers {@code other}. */
    public boolean includes(MediaType other) {
        if (other == null) {
            return false;
        }
        if (isWildcardType()) {
            return true;
        }
        if (!type.equals(other.type)) {
            return false;
        }
        if (subtype.equals(other.subtype) || "*".equals(subtype)) {
            return true;
        }
        if (subtype.startsWith("*+")) {
            int plus = other.subtype.lastIndexOf('+');
            return plus >= 0 && other.subtype.substring(plus + 1).equals(subtype.substring(2));
        }
        return false;
    }

    public boolean isCompatibleWith(MediaType other) {
        return other != null && (includes(other) || other.includes(this));
    }

    /** Same type and subtype, ignoring parameters. */
    public boolean equalsTypeAndSubtype(MediaType other) {
        return other != null && type.equals(other.type) && subtype.equals(other.subtype);
    }

    public jakarta.ws.rs.core.MediaType toJaxRs() {
        return new jakarta.ws.rs.core.MediaType(type, subtype, parameters);
    }

    public static MediaType fromJaxRs(jakarta.ws.rs.core.MediaType mediaType) {
        return mediaType == null
                ? null
                : new MediaType(
                        mediaType.getType(), mediaType.getSubtype(), mediaType.getParameters());
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof MediaType m
                && type.equals(m.type)
                && subtype.equals(m.subtype)
                && parameters.equals(m.parameters);
    }

    @Override
    public int hashCode() {
        return Objects.hash(type, subtype, parameters);
    }

    @Override
    public String toString() {
        StringBuilder sb = new StringBuilder(type).append('/').append(subtype);
        parameters.forEach((k, v) -> sb.append(';').append(k).append('=').append(v));
        return sb.toString();
    }
}
