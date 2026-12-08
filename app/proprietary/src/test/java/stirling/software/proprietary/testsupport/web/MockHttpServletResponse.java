package stirling.software.proprietary.testsupport.web;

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

/** Buffering {@link HttpServletResponse} mirroring Spring's mock accessors. */
public class MockHttpServletResponse implements HttpServletResponse {

    private final ByteArrayOutputStream content = new ByteArrayOutputStream();
    private final Map<String, List<String>> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
    private final List<Cookie> cookies = new ArrayList<>();
    private int status = 200;
    private String errorMessage;
    private String redirectedUrl;
    private String forwardedUrl;
    private String characterEncoding;
    private boolean charsetSet;
    private String contentType;
    private Locale locale = Locale.getDefault();
    private boolean committed;
    private int bufferSize = 4096;
    private PrintWriter writer;
    private ServletOutputStream outputStream;

    public String getContentAsString() {
        flushWriter();
        return content.toString(charset());
    }

    public String getContentAsString(Charset charset) {
        flushWriter();
        return content.toString(charset);
    }

    public byte[] getContentAsByteArray() {
        flushWriter();
        return content.toByteArray();
    }

    public String getRedirectedUrl() {
        return redirectedUrl;
    }

    public String getForwardedUrl() {
        return forwardedUrl;
    }

    public void setForwardedUrl(String forwardedUrl) {
        this.forwardedUrl = forwardedUrl;
    }

    public String getErrorMessage() {
        return errorMessage;
    }

    public Cookie[] getCookies() {
        return cookies.toArray(new Cookie[0]);
    }

    public Cookie getCookie(String name) {
        for (Cookie c : cookies) {
            if (c.getName().equals(name)) {
                return c;
            }
        }
        return null;
    }

    public List<String> getHeaderValues(String name) {
        List<String> v = headers.get(name);
        return v == null ? List.of() : List.copyOf(v);
    }

    public void setCommitted(boolean committed) {
        this.committed = committed;
    }

    private Charset charset() {
        return characterEncoding != null
                ? Charset.forName(characterEncoding)
                : StandardCharsets.UTF_8;
    }

    private void flushWriter() {
        if (writer != null) {
            writer.flush();
        }
    }

    @Override
    public String getCharacterEncoding() {
        return characterEncoding != null ? characterEncoding : "ISO-8859-1";
    }

    @Override
    public String getContentType() {
        return contentType;
    }

    @Override
    public ServletOutputStream getOutputStream() {
        if (outputStream == null) {
            outputStream =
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
                        public void flush() {
                            committed = true;
                        }
                    };
        }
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
        this.charsetSet = charset != null;
    }

    @Override
    public void setContentLength(int len) {
        setIntHeader("Content-Length", len);
    }

    @Override
    public void setContentLengthLong(long len) {
        setHeader("Content-Length", Long.toString(len));
    }

    @Override
    public void setContentType(String type) {
        this.contentType = type;
        if (type != null) {
            int idx = type.toLowerCase(Locale.ROOT).indexOf("charset=");
            if (idx >= 0) {
                characterEncoding = type.substring(idx + 8).trim();
                charsetSet = true;
            } else if (charsetSet && characterEncoding != null) {
                contentType = type + ";charset=" + characterEncoding;
            }
            replaceHeader("Content-Type", contentType);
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
        resetBuffer();
        headers.clear();
        cookies.clear();
        status = 200;
        errorMessage = null;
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

    @Override
    public void addCookie(Cookie cookie) {
        cookies.add(cookie);
        StringBuilder sb = new StringBuilder(cookie.getName()).append('=');
        if (cookie.getValue() != null) {
            sb.append(cookie.getValue());
        }
        if (cookie.getPath() != null) {
            sb.append("; Path=").append(cookie.getPath());
        }
        if (cookie.getDomain() != null) {
            sb.append("; Domain=").append(cookie.getDomain());
        }
        if (cookie.getMaxAge() >= 0) {
            sb.append("; Max-Age=").append(cookie.getMaxAge());
        }
        if (cookie.getSecure()) {
            sb.append("; Secure");
        }
        if (cookie.isHttpOnly()) {
            sb.append("; HttpOnly");
        }
        cookie.getAttributes()
                .forEach(
                        (k, v) -> {
                            if (!List.of("Path", "Domain", "Max-Age", "Secure", "HttpOnly")
                                    .contains(k)) {
                                sb.append("; ").append(k);
                                if (v != null && !v.isEmpty()) {
                                    sb.append('=').append(v);
                                }
                            }
                        });
        headers.computeIfAbsent("Set-Cookie", k -> new ArrayList<>()).add(sb.toString());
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
        if (clearBuffer) {
            resetBuffer();
        }
        redirectedUrl = location;
        status = sc;
        setHeader("Location", location);
        committed = true;
    }

    @Override
    public void setDateHeader(String name, long date) {
        setHeader(name, Long.toString(date));
    }

    @Override
    public void addDateHeader(String name, long date) {
        addHeader(name, Long.toString(date));
    }

    @Override
    public void setHeader(String name, String value) {
        if ("Content-Type".equalsIgnoreCase(name)) {
            setContentType(value);
            return;
        }
        replaceHeader(name, value);
    }

    private void replaceHeader(String name, String value) {
        List<String> list = new ArrayList<>();
        list.add(value);
        headers.put(name, list);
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
        setHeader(name, Integer.toString(value));
    }

    @Override
    public void addIntHeader(String name, int value) {
        addHeader(name, Integer.toString(value));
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
        List<String> v = headers.get(name);
        return v == null || v.isEmpty() ? null : v.get(0);
    }

    @Override
    public Collection<String> getHeaders(String name) {
        return getHeaderValues(name);
    }

    @Override
    public Collection<String> getHeaderNames() {
        return List.copyOf(headers.keySet());
    }
}
