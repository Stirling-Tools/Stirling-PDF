package stirling.software.SPDF.testutil;

import static org.mockito.Mockito.mock;

import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpSession;

/** Stateful request for servlet-level unit tests (stands in for Spring's mock request). */
public class FakeHttpServletRequest extends HttpServletRequestWrapper {

    private String method;
    private String requestUri;
    private String contextPath = "";
    private String queryString;
    private String remoteAddr = "127.0.0.1";
    private long contentLength = -1;
    private String contentType;
    private String scheme = "http";
    private String serverName = "localhost";
    private int serverPort = 80;
    private final Map<String, String> headers = new LinkedHashMap<>();
    private final Map<String, String[]> parameters = new LinkedHashMap<>();
    private final Map<String, Object> attributes = new HashMap<>();
    private HttpSession session;

    public FakeHttpServletRequest(String method, String requestUri) {
        super(mock(HttpServletRequest.class));
        this.method = method;
        this.requestUri = requestUri;
    }

    public void setMethod(String method) {
        this.method = method;
    }

    public void setRequestURI(String requestUri) {
        this.requestUri = requestUri;
    }

    public void setContextPath(String contextPath) {
        this.contextPath = contextPath;
    }

    public void setQueryString(String queryString) {
        this.queryString = queryString;
    }

    public void setRemoteAddr(String remoteAddr) {
        this.remoteAddr = remoteAddr;
    }

    public void setContentLength(long contentLength) {
        this.contentLength = contentLength;
    }

    public void setScheme(String scheme) {
        this.scheme = scheme;
    }

    public void setServerName(String serverName) {
        this.serverName = serverName;
    }

    public void setServerPort(int serverPort) {
        this.serverPort = serverPort;
    }

    public void setContentType(String contentType) {
        this.contentType = contentType;
    }

    @Override
    public String getContentType() {
        return contentType;
    }

    public void addHeader(String name, String value) {
        headers.put(name.toLowerCase(Locale.ROOT), value);
    }

    public void setParameter(String name, String... values) {
        parameters.put(name, values);
    }

    public void setSession(HttpSession session) {
        this.session = session;
    }

    @Override
    public String getMethod() {
        return method;
    }

    @Override
    public String getRequestURI() {
        return requestUri;
    }

    @Override
    public StringBuffer getRequestURL() {
        String port = serverPort == 80 || serverPort == 443 ? "" : ":" + serverPort;
        return new StringBuffer(scheme + "://" + serverName + port).append(requestUri);
    }

    @Override
    public String getServletPath() {
        return requestUri.substring(contextPath.length());
    }

    @Override
    public String getContextPath() {
        return contextPath;
    }

    @Override
    public String getQueryString() {
        return queryString;
    }

    @Override
    public String getRemoteAddr() {
        return remoteAddr;
    }

    @Override
    public String getScheme() {
        return scheme;
    }

    @Override
    public String getServerName() {
        return serverName;
    }

    @Override
    public int getServerPort() {
        return serverPort;
    }

    @Override
    public long getContentLengthLong() {
        return contentLength;
    }

    @Override
    public int getContentLength() {
        return (int) contentLength;
    }

    @Override
    public String getHeader(String name) {
        return headers.get(name.toLowerCase(Locale.ROOT));
    }

    @Override
    public Enumeration<String> getHeaders(String name) {
        String value = getHeader(name);
        return Collections.enumeration(
                value == null ? Collections.emptyList() : Collections.singletonList(value));
    }

    @Override
    public Enumeration<String> getHeaderNames() {
        return Collections.enumeration(headers.keySet());
    }

    @Override
    public String getParameter(String name) {
        String[] values = parameters.get(name);
        return values == null || values.length == 0 ? null : values[0];
    }

    @Override
    public String[] getParameterValues(String name) {
        return parameters.get(name);
    }

    @Override
    public Map<String, String[]> getParameterMap() {
        return Collections.unmodifiableMap(parameters);
    }

    @Override
    public Enumeration<String> getParameterNames() {
        return Collections.enumeration(parameters.keySet());
    }

    @Override
    public Object getAttribute(String name) {
        return attributes.get(name);
    }

    @Override
    public void setAttribute(String name, Object value) {
        attributes.put(name, value);
    }

    @Override
    public void removeAttribute(String name) {
        attributes.remove(name);
    }

    @Override
    public Enumeration<String> getAttributeNames() {
        return Collections.enumeration(attributes.keySet());
    }

    @Override
    public HttpSession getSession(boolean create) {
        if (session == null && create) {
            session = new FakeHttpSession();
        }
        return session;
    }

    @Override
    public HttpSession getSession() {
        return getSession(true);
    }
}
