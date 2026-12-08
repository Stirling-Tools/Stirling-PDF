package stirling.software.common.web;

import java.io.ByteArrayOutputStream;
import java.net.URLDecoder;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** A {@code Content-Disposition} header value, formatted the way browsers expect (RFC 6266). */
public final class ContentDisposition {

    private final String type;
    private final String name;
    private final String filename;
    private final Charset charset;

    private ContentDisposition(String type, String name, String filename, Charset charset) {
        this.type = type;
        this.name = name;
        this.filename = filename;
        this.charset = charset;
    }

    public static Builder builder(String type) {
        return new Builder(type);
    }

    public static Builder attachment() {
        return builder("attachment");
    }

    public static Builder inline() {
        return builder("inline");
    }

    public static Builder formData() {
        return builder("form-data");
    }

    public static ContentDisposition empty() {
        return new ContentDisposition("", null, null, null);
    }

    public String getType() {
        return type;
    }

    public String getName() {
        return name;
    }

    public String getFilename() {
        return filename;
    }

    public Charset getCharset() {
        return charset;
    }

    public boolean isAttachment() {
        return "attachment".equalsIgnoreCase(type);
    }

    public boolean isInline() {
        return "inline".equalsIgnoreCase(type);
    }

    public boolean isFormData() {
        return "form-data".equalsIgnoreCase(type);
    }

    /** Parses a header value; {@code filename*} wins over {@code filename}. */
    public static ContentDisposition parse(String value) {
        List<String> parts = splitParams(value);
        String type = parts.isEmpty() ? "" : parts.get(0).trim();
        String name = null;
        String filename = null;
        Charset charset = null;
        boolean extended = false;
        for (int i = 1; i < parts.size(); i++) {
            String part = parts.get(i).trim();
            int eq = part.indexOf('=');
            if (eq <= 0) {
                continue;
            }
            String key = part.substring(0, eq).trim().toLowerCase(Locale.ROOT);
            String val = part.substring(eq + 1).trim();
            if ("filename*".equals(key)) {
                int first = val.indexOf('\'');
                int second = first < 0 ? -1 : val.indexOf('\'', first + 1);
                if (second > first) {
                    charset = Charset.forName(val.substring(0, first));
                    filename =
                            URLDecoder.decode(
                                    val.substring(second + 1).replace("+", "%2B"), charset);
                    extended = true;
                }
            } else if ("filename".equals(key) && !extended) {
                filename = unquote(val);
            } else if ("name".equals(key)) {
                name = unquote(val);
            }
        }
        return new ContentDisposition(type, name, filename, charset);
    }

    private static List<String> splitParams(String value) {
        List<String> out = new ArrayList<>();
        if (value == null) {
            return out;
        }
        StringBuilder current = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '\\' && quoted && i + 1 < value.length()) {
                current.append(c).append(value.charAt(++i));
                continue;
            }
            if (c == '"') {
                quoted = !quoted;
            }
            if (c == ';' && !quoted) {
                out.add(current.toString());
                current.setLength(0);
            } else {
                current.append(c);
            }
        }
        out.add(current.toString());
        return out;
    }

    private static String unquote(String value) {
        if (value.length() > 1 && value.startsWith("\"") && value.endsWith("\"")) {
            return value.substring(1, value.length() - 1)
                    .replace("\\\"", "\"")
                    .replace("\\\\", "\\");
        }
        return value;
    }

    private static String quote(String value) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }

    private static String asciiFallback(String value) {
        String stripped = Normalizer.normalize(value, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        StringBuilder sb = new StringBuilder(stripped.length());
        for (char c : stripped.toCharArray()) {
            sb.append(c < 0x80 && c >= 0x20 ? c : '_');
        }
        return sb.toString();
    }

    /** RFC 5987 {@code charset''pct-encoded} form. */
    private static String encode(String value, Charset charset) {
        byte[] bytes = value.getBytes(charset);
        ByteArrayOutputStream out = new ByteArrayOutputStream(bytes.length);
        for (byte b : bytes) {
            char c = (char) (b & 0xFF);
            if (Character.isLetterOrDigit(c) && c < 0x80 || "!#$&+-.^_`|~".indexOf(c) >= 0) {
                out.write(b);
            } else {
                out.write('%');
                out.write(Character.toUpperCase(Character.forDigit((b >> 4) & 0xF, 16)));
                out.write(Character.toUpperCase(Character.forDigit(b & 0xF, 16)));
            }
        }
        return charset.name() + "''" + out.toString(StandardCharsets.US_ASCII);
    }

    @Override
    public String toString() {
        StringBuilder sb = new StringBuilder(type);
        if (name != null) {
            sb.append("; name=").append(quote(name));
        }
        if (filename != null) {
            if (charset == null || StandardCharsets.US_ASCII.equals(charset)) {
                sb.append("; filename=").append(quote(filename));
            } else {
                sb.append("; filename=").append(quote(asciiFallback(filename)));
                sb.append("; filename*=").append(encode(filename, charset));
            }
        }
        return sb.toString();
    }

    /** Fluent builder. */
    public static final class Builder {
        private final String type;
        private String name;
        private String filename;
        private Charset charset;

        private Builder(String type) {
            this.type = type;
        }

        public Builder name(String name) {
            this.name = name;
            return this;
        }

        public Builder filename(String filename) {
            this.filename = filename;
            return this;
        }

        public Builder filename(String filename, Charset charset) {
            this.filename = filename;
            this.charset = charset;
            return this;
        }

        public ContentDisposition build() {
            return new ContentDisposition(type, name, filename, charset);
        }
    }
}
