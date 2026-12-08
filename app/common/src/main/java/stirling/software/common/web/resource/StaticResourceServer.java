package stirling.software.common.web.resource;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.JarURLConnection;
import java.net.URISyntaxException;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.web.MediaTypeFactory;

/**
 * Spring's ResourceHttpRequestHandler for GET/HEAD: first matching handler wins, locations in
 * order, Last-Modified/If-Modified-Since, single byte ranges and precompressed siblings.
 */
@Slf4j
public final class StaticResourceServer {

    private static final int MAX_DECODE_PASSES = 4;
    private static final Pattern RANGE = Pattern.compile("^bytes=(\\d*)-(\\d*)$");

    private final List<ResourceHandlerRegistration> handlers;

    public StaticResourceServer(List<ResourceHandlerRegistration> handlers) {
        this.handlers = List.copyOf(handlers);
    }

    /** A resolved file: where it came from, plus its encoded sibling if one was picked. */
    record Found(URL url, String name, long length, long lastModified, String encoding) {}

    /** True when a handler pattern matched; the response is then complete (200, 304 or 404). */
    public boolean handle(HttpServletRequest request, HttpServletResponse response, String rawPath)
            throws IOException {
        String path = decode(rawPath);
        if (path == null) {
            return false;
        }
        for (ResourceHandlerRegistration handler : handlers) {
            String within = handler.pathWithinPattern(path);
            if (within == null) {
                continue;
            }
            Found found = isInvalid(within) ? null : resolve(handler, within, request);
            if (found == null) {
                response.sendError(HttpServletResponse.SC_NOT_FOUND);
                return true;
            }
            write(handler, found, request, response);
            return true;
        }
        return false;
    }

    /** True when a handler would serve an existing file for this path. */
    public boolean exists(HttpServletRequest request, String rawPath) {
        String path = decode(rawPath);
        if (path == null) {
            return false;
        }
        for (ResourceHandlerRegistration handler : handlers) {
            String within = handler.pathWithinPattern(path);
            if (within != null) {
                return !isInvalid(within) && resolve(handler, within, null) != null;
            }
        }
        return false;
    }

    Found resolve(ResourceHandlerRegistration handler, String within, HttpServletRequest request) {
        List<String> locations = handler.getLocations();
        if (handler.getBundledOnlyFolder() != null
                && targetsFolder(within, handler.getBundledOnlyFolder())) {
            locations = locations.stream().filter(l -> l.startsWith("classpath:")).toList();
        }
        for (String location : locations) {
            Found plain = lookup(location, within, null);
            if (plain == null) {
                continue;
            }
            if (request != null && handler.isPrecompressed()) {
                for (String coding : List.of("br", "gzip")) {
                    if (!accepts(request, coding)) {
                        continue;
                    }
                    Found encoded = lookup(location, within + extension(coding), coding);
                    if (encoded != null) {
                        return new Found(
                                encoded.url(),
                                within,
                                encoded.length(),
                                encoded.lastModified(),
                                coding);
                    }
                }
            }
            return plain;
        }
        return null;
    }

    private static String extension(String coding) {
        return "br".equals(coding) ? ".br" : ".gz";
    }

    private static Found lookup(String location, String relative, String encoding) {
        try {
            if (location.startsWith("file:")) {
                Path base = Path.of(location.substring(5)).toAbsolutePath().normalize();
                Path file = base.resolve(relative).normalize();
                if (!file.startsWith(base)
                        || !Files.isRegularFile(file)
                        || !Files.isReadable(file)) {
                    return null;
                }
                return new Found(
                        file.toUri().toURL(),
                        relative,
                        Files.size(file),
                        Files.getLastModifiedTime(file).toMillis(),
                        encoding);
            }
            if (location.startsWith("classpath:")) {
                String base = location.substring("classpath:".length());
                base = base.startsWith("/") ? base.substring(1) : base;
                URL url = classLoader().getResource(base + relative);
                if (url == null || isDirectory(url)) {
                    return null;
                }
                URLConnection connection = url.openConnection();
                connection.setUseCaches(false);
                long length = connection.getContentLengthLong();
                long modified = connection.getLastModified();
                closeQuietly(connection);
                return new Found(url, relative, length, modified, encoding);
            }
        } catch (IOException | RuntimeException e) {
            log.debug("Static lookup failed for {} in {}", relative, location, e);
        }
        return null;
    }

    private static ClassLoader classLoader() {
        ClassLoader tccl = Thread.currentThread().getContextClassLoader();
        return tccl != null ? tccl : StaticResourceServer.class.getClassLoader();
    }

    private static boolean isDirectory(URL url) throws IOException {
        if ("file".equals(url.getProtocol())) {
            try {
                return !Files.isRegularFile(Path.of(url.toURI()));
            } catch (URISyntaxException e) {
                return true;
            }
        }
        URLConnection connection = url.openConnection();
        if (connection instanceof JarURLConnection jar) {
            connection.setUseCaches(false);
            boolean dir = jar.getJarEntry() == null || jar.getJarEntry().isDirectory();
            closeQuietly(connection);
            return dir;
        }
        return url.getPath().endsWith("/");
    }

    private static void closeQuietly(URLConnection connection) {
        try {
            connection.getInputStream().close();
        } catch (IOException e) {
            // Only frees the jar handle
        }
    }

    private static void write(
            ResourceHandlerRegistration handler,
            Found found,
            HttpServletRequest request,
            HttpServletResponse response)
            throws IOException {
        if (handler.getCacheControl() != null
                && handler.getCacheControl().getHeaderValue() != null) {
            response.setHeader("Cache-Control", handler.getCacheControl().getHeaderValue());
        }
        long modified = found.lastModified() / 1000 * 1000;
        if (modified > 0) {
            long since = dateHeader(request, "If-Modified-Since");
            if (since >= 0 && modified <= since) {
                response.setStatus(HttpServletResponse.SC_NOT_MODIFIED);
                return;
            }
            response.setDateHeader("Last-Modified", modified);
        }
        String type =
                MediaTypeFactory.getMediaType(found.name())
                        .map(Object::toString)
                        .orElse("application/octet-stream");
        response.setContentType(type);
        if (found.encoding() != null) {
            response.setHeader("Content-Encoding", found.encoding());
            response.addHeader("Vary", "Accept-Encoding");
        }
        response.setHeader("Accept-Ranges", "bytes");
        boolean head = "HEAD".equals(request.getMethod());
        long length = found.length();
        long[] range = length >= 0 ? range(request.getHeader("Range"), length) : null;
        if (range != null && range.length == 0) {
            response.setHeader("Content-Range", "bytes */" + length);
            response.setStatus(HttpServletResponse.SC_REQUESTED_RANGE_NOT_SATISFIABLE);
            return;
        }
        long start = range == null ? 0 : range[0];
        long count = range == null ? length : range[1] - range[0] + 1;
        if (range != null) {
            response.setStatus(HttpServletResponse.SC_PARTIAL_CONTENT);
            response.setHeader(
                    "Content-Range", "bytes " + range[0] + "-" + range[1] + "/" + length);
        }
        if (count >= 0) {
            response.setContentLengthLong(count);
        }
        if (head) {
            return;
        }
        try (InputStream in = found.url().openStream()) {
            OutputStream out = response.getOutputStream();
            in.skipNBytes(start);
            if (count < 0) {
                in.transferTo(out);
            } else {
                copy(in, out, count);
            }
        }
    }

    private static void copy(InputStream in, OutputStream out, long count) throws IOException {
        byte[] buffer = new byte[16384];
        long left = count;
        while (left > 0) {
            int n = in.read(buffer, 0, (int) Math.min(buffer.length, left));
            if (n < 0) {
                break;
            }
            out.write(buffer, 0, n);
            left -= n;
        }
    }

    private static long dateHeader(HttpServletRequest request, String name) {
        try {
            return request.getDateHeader(name);
        } catch (IllegalArgumentException e) {
            return -1;
        }
    }

    /** null for no or unsupported range, empty when unsatisfiable, else {start, end}. */
    static long[] range(String header, long length) {
        if (header == null) {
            return null;
        }
        Matcher m = RANGE.matcher(header.trim());
        if (!m.matches() || (m.group(1).isEmpty() && m.group(2).isEmpty())) {
            return null;
        }
        try {
            long start;
            long end;
            if (m.group(1).isEmpty()) {
                long suffix = Long.parseLong(m.group(2));
                start = Math.max(0, length - suffix);
                end = length - 1;
            } else {
                start = Long.parseLong(m.group(1));
                end =
                        m.group(2).isEmpty()
                                ? length - 1
                                : Math.min(Long.parseLong(m.group(2)), length - 1);
            }
            return start >= length || start > end ? new long[0] : new long[] {start, end};
        } catch (NumberFormatException e) {
            return null;
        }
    }

    // Spring's isInvalidPath: traversal, WEB-INF/META-INF, URLs and backslashes are refused
    static boolean isInvalid(String path) {
        if (path.isEmpty() || path.endsWith("/")) {
            return true;
        }
        String lower = path.toLowerCase(Locale.ROOT);
        if (path.indexOf('\\') >= 0 || path.indexOf(':') >= 0 || path.indexOf('\0') >= 0) {
            return true;
        }
        for (String segment : lower.split("/")) {
            if (segment.equals("..")
                    || segment.equals(".")
                    || segment.isEmpty()
                    || segment.equals("web-inf")
                    || segment.equals("meta-inf")) {
                return true;
            }
        }
        return path.indexOf('%') >= 0;
    }

    /** Percent-decodes once; {@code null} when malformed. */
    static String decode(String raw) {
        if (raw == null || raw.indexOf('%') < 0) {
            return raw;
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c != '%') {
                out.writeBytes(String.valueOf(c).getBytes(StandardCharsets.UTF_8));
                continue;
            }
            if (i + 2 >= raw.length()) {
                return null;
            }
            int hi = Character.digit(raw.charAt(i + 1), 16);
            int lo = Character.digit(raw.charAt(i + 2), 16);
            if (hi < 0 || lo < 0) {
                return null;
            }
            out.write((hi << 4) + lo);
            i += 2;
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    /**
     * The folder is matched however the filesystem might resolve it: any case, up to {@link
     * #MAX_DECODE_PASSES} decodes, either separator, Windows stream suffixes and trailing dots.
     */
    static boolean targetsFolder(String path, String folder) {
        String current = path;
        for (int pass = 0; ; pass++) {
            String next = decode(current);
            if (next == null || pass == MAX_DECODE_PASSES) {
                return true;
            }
            if (next.equals(current)) {
                break;
            }
            current = next;
        }
        for (String segment : current.split("[/\\\\]")) {
            String name = windowsName(segment);
            if (!name.isEmpty()) {
                return name.toLowerCase(Locale.ROOT).equals(folder);
            }
        }
        return false;
    }

    private static String windowsName(String segment) {
        int stream = segment.indexOf(':');
        String name = stream >= 0 ? segment.substring(0, stream) : segment;
        int end = name.length();
        while (end > 0 && (name.charAt(end - 1) == '.' || name.charAt(end - 1) == ' ')) {
            end--;
        }
        return name.substring(0, end);
    }

    // An explicit q=0 refuses the coding (RFC 9110 12.5.3); other qvalues do not reorder
    static boolean accepts(HttpServletRequest request, String coding) {
        String header = request.getHeader("Accept-Encoding");
        if (header == null) {
            return false;
        }
        for (String token : header.toLowerCase(Locale.ROOT).split(",")) {
            String[] parts = token.split(";");
            if (!parts[0].trim().equals(coding)) {
                continue;
            }
            boolean refused = false;
            for (int i = 1; i < parts.length; i++) {
                String param = parts[i].trim();
                if (param.startsWith("q=")) {
                    try {
                        refused = Double.parseDouble(param.substring(2).trim()) == 0;
                    } catch (NumberFormatException e) {
                        // Invalid qvalue is not a refusal
                    }
                    break;
                }
            }
            if (!refused) {
                return true;
            }
        }
        return false;
    }
}
