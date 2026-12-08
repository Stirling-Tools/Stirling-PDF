package stirling.software.saas.test;

import java.io.ByteArrayOutputStream;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

import jakarta.servlet.ServletOutputStream;
import jakarta.servlet.WriteListener;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletResponse;

/** In-memory HttpServletResponse with spring-test's MockHttpServletResponse accessors. */
public class MockHttpServletResponse implements HttpServletResponse {

    private final ByteArrayOutputStream content = new ByteArrayOutputStream();
    private final Map<String, List<String>> headers =
            new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
    private final List<Cookie> cookies = new ArrayList<>();
    private int status = 200;
    private String errorMessage;
    private String redirectedUrl;
    private String contentType;
    private String characterEncoding;
    private boolean committed;
    private PrintWriter writer;
    private Locale locale = Locale.getDefault();
    private int bufferSize = 4096;

    private final ServletOutputStream outputStream =
            new ServletOutputStream() {
                @Override
                public boolean isReady() {
                    return true;
                }

                @Override
                public void setWriteListener(WriteListener writeListener) {}

                @Override
                public void write(int b) {
                    content.write(b);
                }

                @Override
                public void write(byte[] b, int off, int len) {
                    content.write(b, off, len);
                }
            };

    public byte[] getContentAsByteArray() {
        flushWriter();
        return content.toByteArray();
    }

    public String getContentAsString() {
        flushWriter();
        return content.toString(charset());
    }

    public String getContentAsString(Charset charset) {
        flushWriter();
        return content.toString(charset);
    }

    public String getErrorMessage() {
        return errorMessage;
    }

    public String getRedirectedUrl() {
        return redirectedUrl;
    }

    public Cookie getCookie(String name) {
        return cookies.stream().filter(c -> c.getName().equals(name)).findFirst().orElse(null);
    }

    public Cookie[] getCookies() {
        return cookies.toArray(new Cookie[0]);
    }

    public void setCommitted(boolean committed) {
        this.committed = committed;
    }

    private Charset charset() {
        return characterEncoding == null
                ? StandardCharsets.UTF_8
                : Charset.forName(characterEncoding);
    }

    private void flushWriter() {
        if (writer != null) {
            writer.flush();
        }
    }

    @Override
    public void addCookie(Cookie cookie) {
        cookies.add(cookie);
    }

    @Override
    public boolean containsHeader(String name) {
        return headers.containsKey(name);
    }

    @Override
    public String encodeURL(String url) {
        return url;
    }

    @Override
    public String encodeRedirectURL(String url) {
        return url;
    }

    @Override
    public void sendError(int sc, String msg) {
        status = sc;
        errorMessage = msg;
        committed = true;
    }

    @Override
    public void sendError(int sc) {
        sendError(sc, null);
    }

    @Override
    public void sendRedirect(String location) {
        sendRedirect(location, 302, true);
    }

    public void sendRedirect(String location, int sc, boolean clearBuffer) {
        redirectedUrl = location;
        setHeader("Location", location);
        status = sc;
        committed = true;
    }

    @Override
    public void setDateHeader(String name, long date) {
        setHeader(name, String.valueOf(date));
    }

    @Override
    public void addDateHeader(String name, long date) {
        addHeader(name, String.valueOf(date));
    }

    @Override
    public void setHeader(String name, String value) {
        if ("Content-Type".equalsIgnoreCase(name)) {
            setContentType(value);
            return;
        }
        List<String> values = new ArrayList<>();
        values.add(value);
        headers.put(name, values);
    }

    @Override
    public void addHeader(String name, String value) {
        if ("Content-Type".equalsIgnoreCase(name)) {
            setContentType(value);
            return;
        }
        headers.computeIfAbsent(name, k -> new ArrayList<>()).add(value);
    }

    @Override
    public void setIntHeader(String name, int value) {
        setHeader(name, String.valueOf(value));
    }

    @Override
    public void addIntHeader(String name, int value) {
        addHeader(name, String.valueOf(value));
    }

    @Override
    public void setStatus(int sc) {
        if (!committed) {
            status = sc;
        }
    }

    @Override
    public int getStatus() {
        return status;
    }

    @Override
    public String getHeader(String name) {
        List<String> values = headers.get(name);
        return values == null || values.isEmpty() ? null : values.get(0);
    }

    @Override
    public Collection<String> getHeaders(String name) {
        List<String> values = headers.get(name);
        return values == null ? List.of() : List.copyOf(values);
    }

    @Override
    public Collection<String> getHeaderNames() {
        return List.copyOf(headers.keySet());
    }

    @Override
    public String getCharacterEncoding() {
        return characterEncoding == null ? "ISO-8859-1" : characterEncoding;
    }

    @Override
    public String getContentType() {
        return contentType;
    }

    @Override
    public ServletOutputStream getOutputStream() {
        return outputStream;
    }

    @Override
    public PrintWriter getWriter() {
        if (writer == null) {
            writer = new PrintWriter(new OutputStreamWriter(content, charset()), true);
        }
        return writer;
    }

    @Override
    public void setCharacterEncoding(String charset) {
        this.characterEncoding = charset;
    }

    @Override
    public void setContentLength(int len) {
        setHeader("Content-Length", String.valueOf(len));
    }

    @Override
    public void setContentLengthLong(long len) {
        setHeader("Content-Length", String.valueOf(len));
    }

    @Override
    public void setContentType(String type) {
        this.contentType = type;
        if (type != null) {
            int idx = type.toLowerCase(Locale.ROOT).indexOf("charset=");
            if (idx >= 0) {
                characterEncoding = type.substring(idx + 8).trim();
            }
            List<String> values = new ArrayList<>();
            values.add(type);
            headers.put("Content-Type", values);
        } else {
            headers.remove("Content-Type");
        }
    }

    @Override
    public void setBufferSize(int size) {
        bufferSize = size;
    }

    @Override
    public int getBufferSize() {
        return bufferSize;
    }

    @Override
    public void flushBuffer() {
        flushWriter();
        committed = true;
    }

    @Override
    public void resetBuffer() {
        content.reset();
    }

    @Override
    public boolean isCommitted() {
        return committed;
    }

    @Override
    public void reset() {
        content.reset();
        headers.clear();
        status = 200;
        contentType = null;
        characterEncoding = null;
    }

    @Override
    public void setLocale(Locale loc) {
        locale = loc;
    }

    @Override
    public Locale getLocale() {
        return locale;
    }
}
