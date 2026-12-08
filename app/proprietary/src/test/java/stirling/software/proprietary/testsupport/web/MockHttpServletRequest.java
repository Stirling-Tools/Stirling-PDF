package stirling.software.proprietary.testsupport.web;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

import jakarta.servlet.AsyncContext;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.ReadListener;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.ServletConnection;
import jakarta.servlet.ServletContext;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import jakarta.servlet.http.HttpUpgradeHandler;
import jakarta.servlet.http.Part;

/** Settable {@link HttpServletRequest} with the defaults of Spring's mock of the same name. */
public class MockHttpServletRequest implements HttpServletRequest {

    private final Map<String, Object> attributes = new LinkedHashMap<>();
    private final Map<String, List<String>> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
    private final Map<String, String[]> parameters = new LinkedHashMap<>();
    private final Map<String, Part> parts = new LinkedHashMap<>();
    private String method = "";
    private String requestURI = "";
    private String contextPath = "";
    private String servletPath = "";
    private String pathInfo;
    private String queryString;
    private String scheme = "http";
    private String serverName = "localhost";
    private int serverPort = 80;
    private String remoteAddr = "127.0.0.1";
    private String remoteHost = "localhost";
    private int remotePort = 80;
    private String localAddr = "127.0.0.1";
    private String localName = "localhost";
    private int localPort = 80;
    private String protocol = "HTTP/1.1";
    private String characterEncoding;
    private String contentType;
    private byte[] content;
    private ServletInputStream stream;
    private Cookie[] cookies;
    private HttpSession session;
    private Principal userPrincipal;
    private String remoteUser;
    private String authType;
    private boolean secure;
    private Locale locale = Locale.ENGLISH;
    private DispatcherType dispatcherType = DispatcherType.REQUEST;
    private ServletContext servletContext;
    private boolean asyncStarted;
    private boolean asyncSupported;

    public MockHttpServletRequest() {}

    public MockHttpServletRequest(String method, String requestURI) {
        this.method = method;
        this.requestURI = requestURI;
    }

    public MockHttpServletRequest(ServletContext servletContext) {
        this.servletContext = servletContext;
    }

    public void setMethod(String method) {
        this.method = method;
    }

    public void setRequestURI(String requestURI) {
        this.requestURI = requestURI;
    }

    public void setContextPath(String contextPath) {
        this.contextPath = contextPath;
    }

    public void setServletPath(String servletPath) {
        this.servletPath = servletPath;
    }

    public void setPathInfo(String pathInfo) {
        this.pathInfo = pathInfo;
    }

    public void setQueryString(String queryString) {
        this.queryString = queryString;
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

    public void setRemoteAddr(String remoteAddr) {
        this.remoteAddr = remoteAddr;
    }

    public void setRemoteHost(String remoteHost) {
        this.remoteHost = remoteHost;
    }

    public void setRemotePort(int remotePort) {
        this.remotePort = remotePort;
    }

    public void setLocalAddr(String localAddr) {
        this.localAddr = localAddr;
    }

    public void setLocalName(String localName) {
        this.localName = localName;
    }

    public void setLocalPort(int localPort) {
        this.localPort = localPort;
    }

    public void setProtocol(String protocol) {
        this.protocol = protocol;
    }

    public void setSecure(boolean secure) {
        this.secure = secure;
    }

    public void setContentType(String contentType) {
        this.contentType = contentType;
        if (contentType != null) {
            int idx = contentType.toLowerCase(Locale.ROOT).indexOf("charset=");
            if (idx >= 0) {
                characterEncoding = contentType.substring(idx + 8).trim();
            }
        }
    }

    public void setContent(byte[] content) {
        this.content = content;
        this.stream = null;
    }

    public byte[] getContentAsByteArray() {
        return content;
    }

    public String getContentAsString() {
        return content == null ? null : new String(content, charset());
    }

    public void setCookies(Cookie... cookies) {
        this.cookies = cookies == null || cookies.length == 0 ? null : cookies;
    }

    public void setSession(HttpSession session) {
        this.session = session;
    }

    public void setUserPrincipal(Principal userPrincipal) {
        this.userPrincipal = userPrincipal;
    }

    public void setRemoteUser(String remoteUser) {
        this.remoteUser = remoteUser;
    }

    public void setAuthType(String authType) {
        this.authType = authType;
    }

    public void setDispatcherType(DispatcherType dispatcherType) {
        this.dispatcherType = dispatcherType;
    }

    public void setAsyncSupported(boolean asyncSupported) {
        this.asyncSupported = asyncSupported;
    }

    public void setPreferredLocales(List<Locale> locales) {
        this.locale = locales.get(0);
    }

    public void addPreferredLocale(Locale locale) {
        this.locale = locale;
    }

    public void addHeader(String name, Object value) {
        headers.computeIfAbsent(name, k -> new ArrayList<>()).add(String.valueOf(value));
        if ("Content-Type".equalsIgnoreCase(name) && contentType == null) {
            setContentType(String.valueOf(value));
        }
    }

    public void removeHeader(String name) {
        headers.remove(name);
    }

    public void setParameter(String name, String... values) {
        parameters.put(name, values);
    }

    public void setParameters(Map<String, ?> params) {
        params.forEach(
                (k, v) -> {
                    if (v instanceof String[] arr) {
                        setParameter(k, arr);
                    } else {
                        setParameter(k, String.valueOf(v));
                    }
                });
    }

    public void addParameter(String name, String... values) {
        String[] old = parameters.get(name);
        if (old == null) {
            parameters.put(name, values);
            return;
        }
        String[] merged = new String[old.length + values.length];
        System.arraycopy(old, 0, merged, 0, old.length);
        System.arraycopy(values, 0, merged, old.length, values.length);
        parameters.put(name, merged);
    }

    public void removeParameter(String name) {
        parameters.remove(name);
    }

    public void addPart(Part part) {
        parts.put(part.getName(), part);
    }

    public void setServletContext(ServletContext servletContext) {
        this.servletContext = servletContext;
    }

    private Charset charset() {
        return characterEncoding != null
                ? Charset.forName(characterEncoding)
                : StandardCharsets.UTF_8;
    }

    @Override
    public Object getAttribute(String name) {
        return attributes.get(name);
    }

    @Override
    public Enumeration<String> getAttributeNames() {
        return Collections.enumeration(new ArrayList<>(attributes.keySet()));
    }

    @Override
    public String getCharacterEncoding() {
        return characterEncoding;
    }

    @Override
    public void setCharacterEncoding(String env) {
        this.characterEncoding = env;
    }

    @Override
    public int getContentLength() {
        return content == null ? -1 : content.length;
    }

    @Override
    public long getContentLengthLong() {
        return getContentLength();
    }

    @Override
    public String getContentType() {
        return contentType;
    }

    @Override
    public ServletInputStream getInputStream() {
        // One stream per request, as Spring's mock: what a filter reads stays consumed
        if (stream != null) {
            return stream;
        }
        ByteArrayInputStream in = new ByteArrayInputStream(content == null ? new byte[0] : content);
        stream =
                new ServletInputStream() {
                    @Override
                    public boolean isFinished() {
                        return in.available() == 0;
                    }

                    @Override
                    public boolean isReady() {
                        return true;
                    }

                    @Override
                    public void setReadListener(ReadListener readListener) {}

                    @Override
                    public int read() {
                        return in.read();
                    }

                    @Override
                    public int read(byte[] b, int off, int len) {
                        return in.read(b, off, len);
                    }

                    @Override
                    public int available() {
                        return in.available();
                    }
                };
        return stream;
    }

    @Override
    public String getParameter(String name) {
        String[] v = parameters.get(name);
        return v == null || v.length == 0 ? null : v[0];
    }

    @Override
    public Enumeration<String> getParameterNames() {
        return Collections.enumeration(new ArrayList<>(parameters.keySet()));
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
    public String getProtocol() {
        return protocol;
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
    public BufferedReader getReader() {
        return new BufferedReader(new InputStreamReader(getInputStream(), charset()));
    }

    @Override
    public String getRemoteAddr() {
        return remoteAddr;
    }

    @Override
    public String getRemoteHost() {
        return remoteHost;
    }

    @Override
    public void setAttribute(String name, Object o) {
        if (o == null) {
            attributes.remove(name);
        } else {
            attributes.put(name, o);
        }
    }

    @Override
    public void removeAttribute(String name) {
        attributes.remove(name);
    }

    @Override
    public Locale getLocale() {
        return locale;
    }

    @Override
    public Enumeration<Locale> getLocales() {
        return Collections.enumeration(List.of(locale));
    }

    @Override
    public boolean isSecure() {
        return secure || "https".equalsIgnoreCase(scheme);
    }

    @Override
    public RequestDispatcher getRequestDispatcher(String path) {
        return null;
    }

    @Override
    public int getRemotePort() {
        return remotePort;
    }

    @Override
    public String getLocalName() {
        return localName;
    }

    @Override
    public String getLocalAddr() {
        return localAddr;
    }

    @Override
    public int getLocalPort() {
        return localPort;
    }

    @Override
    public ServletContext getServletContext() {
        return servletContext;
    }

    @Override
    public AsyncContext startAsync() {
        asyncStarted = true;
        return null;
    }

    @Override
    public AsyncContext startAsync(ServletRequest servletRequest, ServletResponse servletResponse) {
        asyncStarted = true;
        return null;
    }

    @Override
    public boolean isAsyncStarted() {
        return asyncStarted;
    }

    @Override
    public boolean isAsyncSupported() {
        return asyncSupported;
    }

    @Override
    public AsyncContext getAsyncContext() {
        return null;
    }

    @Override
    public DispatcherType getDispatcherType() {
        return dispatcherType;
    }

    @Override
    public String getRequestId() {
        return "";
    }

    @Override
    public String getProtocolRequestId() {
        return "";
    }

    @Override
    public ServletConnection getServletConnection() {
        return null;
    }

    @Override
    public String getAuthType() {
        return authType;
    }

    @Override
    public Cookie[] getCookies() {
        return cookies;
    }

    @Override
    public long getDateHeader(String name) {
        String v = getHeader(name);
        return v == null ? -1L : Long.parseLong(v);
    }

    @Override
    public String getHeader(String name) {
        List<String> v = headers.get(name);
        return v == null || v.isEmpty() ? null : v.get(0);
    }

    @Override
    public Enumeration<String> getHeaders(String name) {
        List<String> v = headers.get(name);
        return Collections.enumeration(v == null ? List.of() : v);
    }

    @Override
    public Enumeration<String> getHeaderNames() {
        return Collections.enumeration(new ArrayList<>(headers.keySet()));
    }

    @Override
    public int getIntHeader(String name) {
        String v = getHeader(name);
        return v == null ? -1 : Integer.parseInt(v);
    }

    @Override
    public String getMethod() {
        return method;
    }

    @Override
    public String getPathInfo() {
        return pathInfo;
    }

    @Override
    public String getPathTranslated() {
        return null;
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
    public String getRemoteUser() {
        return remoteUser != null
                ? remoteUser
                : userPrincipal != null ? userPrincipal.getName() : null;
    }

    @Override
    public boolean isUserInRole(String role) {
        return false;
    }

    @Override
    public Principal getUserPrincipal() {
        return userPrincipal;
    }

    @Override
    public String getRequestedSessionId() {
        return session == null ? null : session.getId();
    }

    @Override
    public String getRequestURI() {
        return requestURI;
    }

    @Override
    public StringBuffer getRequestURL() {
        StringBuffer url = new StringBuffer(scheme).append("://").append(serverName);
        boolean defaultPort =
                ("http".equalsIgnoreCase(scheme) && serverPort == 80)
                        || ("https".equalsIgnoreCase(scheme) && serverPort == 443);
        if (serverPort > 0 && !defaultPort) {
            url.append(':').append(serverPort);
        }
        if (requestURI != null && !requestURI.isEmpty()) {
            url.append(requestURI);
        }
        return url;
    }

    @Override
    public String getServletPath() {
        return servletPath;
    }

    @Override
    public HttpSession getSession(boolean create) {
        if (session instanceof MockHttpSession m && m.isInvalid()) {
            session = null;
        }
        if (session == null && create) {
            session = new MockHttpSession(servletContext);
        }
        return session;
    }

    @Override
    public HttpSession getSession() {
        return getSession(true);
    }

    @Override
    public String changeSessionId() {
        HttpSession s = getSession();
        return s instanceof MockHttpSession m ? m.changeId() : s.getId();
    }

    @Override
    public boolean isRequestedSessionIdValid() {
        return session != null;
    }

    @Override
    public boolean isRequestedSessionIdFromCookie() {
        return session != null;
    }

    @Override
    public boolean isRequestedSessionIdFromURL() {
        return false;
    }

    @Override
    public boolean authenticate(HttpServletResponse response) {
        return userPrincipal != null;
    }

    @Override
    public void login(String username, String password) {
        throw new UnsupportedOperationException();
    }

    @Override
    public void logout() {
        userPrincipal = null;
        remoteUser = null;
        authType = null;
    }

    @Override
    public Collection<Part> getParts() {
        return parts.values();
    }

    @Override
    public Part getPart(String name) {
        return parts.get(name);
    }

    @Override
    public <T extends HttpUpgradeHandler> T upgrade(Class<T> handlerClass) {
        throw new UnsupportedOperationException();
    }
}
