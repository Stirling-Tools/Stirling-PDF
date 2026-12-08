package stirling.software.common.web;

import jakarta.servlet.http.HttpServletRequest;

/** {@link UriComponentsBuilder} seeded from the current servlet request. */
public final class ServletUriComponentsBuilder extends UriComponentsBuilder {

    private ServletUriComponentsBuilder() {}

    private static HttpServletRequest current() {
        return RequestContextHolder.currentRequestAttributes().getRequest();
    }

    public static ServletUriComponentsBuilder fromContextPath(HttpServletRequest request) {
        ServletUriComponentsBuilder b = new ServletUriComponentsBuilder();
        b.scheme = request.getScheme();
        b.host = request.getServerName();
        int port = request.getServerPort();
        boolean defaultPort =
                ("http".equals(b.scheme) && port == 80)
                        || ("https".equals(b.scheme) && port == 443);
        b.port = defaultPort ? -1 : port;
        b.path.append(request.getContextPath() == null ? "" : request.getContextPath());
        return b;
    }

    public static ServletUriComponentsBuilder fromCurrentContextPath() {
        return fromContextPath(current());
    }

    public static ServletUriComponentsBuilder fromRequestUri(HttpServletRequest request) {
        ServletUriComponentsBuilder b = fromContextPath(request);
        b.replacePath(request.getRequestURI());
        return b;
    }

    public static ServletUriComponentsBuilder fromCurrentRequestUri() {
        return fromRequestUri(current());
    }

    public static ServletUriComponentsBuilder fromCurrentRequest() {
        HttpServletRequest request = current();
        ServletUriComponentsBuilder b = fromRequestUri(request);
        if (request.getQueryString() != null) {
            UriComponentsBuilder parsed =
                    UriComponentsBuilder.fromUriString("http://x/?" + request.getQueryString());
            b.query.putAll(parsed.build().getQueryParams());
        }
        return b;
    }
}
