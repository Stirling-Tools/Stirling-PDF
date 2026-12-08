package stirling.software.common.security.web;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;

/**
 * Port of Spring Security's {@code StrictHttpFirewall}: rejects non-normalized or encoded-trick
 * URLs and unknown methods up front, and checks header and parameter values lazily on read.
 */
public class StrictHttpFirewall {

    private static final Pattern ASSIGNED_AND_NOT_ISO_CONTROL =
            Pattern.compile("[\\p{IsAssigned}&&[^\\p{IsControl}]]*");

    private static final Set<String> ALLOWED_METHODS =
            Set.of("DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT");

    private static final List<String> ENCODED_BLOCKLIST =
            List.of(
                    ";", "%3b", "%3B", "%2f", "%2F", "\\", "%5c", "%5C", "\0", "%00", "%25", "%2e",
                    "%2E", "//", "\r", "%0d", "%0D", "\n", "%0a", "%0A", "\u2028", "\u2029");

    private static final List<String> DECODED_BLOCKLIST =
            List.of(";", "\\", "\0", "//", "\r", "\n", "\u2028", "\u2029", "%");

    private Predicate<String> allowedHeaderNames =
            v -> v != null && ASSIGNED_AND_NOT_ISO_CONTROL.matcher(v).matches();
    private Predicate<String> allowedHeaderValues = allowedHeaderNames;
    private Predicate<String> allowedParameterNames = allowedHeaderNames;
    private Predicate<String> allowedParameterValues = v -> true;

    public void setAllowedHeaderNames(Predicate<String> p) {
        this.allowedHeaderNames = p;
    }

    public void setAllowedHeaderValues(Predicate<String> p) {
        this.allowedHeaderValues = p;
    }

    public void setAllowedParameterNames(Predicate<String> p) {
        this.allowedParameterNames = p;
    }

    public void setAllowedParameterValues(Predicate<String> p) {
        this.allowedParameterValues = p;
    }

    public HttpServletRequest getFirewalledRequest(HttpServletRequest request) {
        String method = request.getMethod();
        if (!ALLOWED_METHODS.contains(method)) {
            throw new RequestRejectedException(
                    "The request was rejected because the HTTP method \""
                            + method
                            + "\" was not included within the list of allowed HTTP methods");
        }
        for (String value : new String[] {request.getRequestURI(), request.getContextPath()}) {
            rejectIfContains(value, ENCODED_BLOCKLIST);
        }
        for (String value : new String[] {request.getServletPath(), request.getPathInfo()}) {
            rejectIfContains(value, DECODED_BLOCKLIST);
        }
        for (String value :
                new String[] {
                    request.getRequestURI(),
                    request.getContextPath(),
                    request.getServletPath(),
                    request.getPathInfo()
                }) {
            if (!isNormalized(value)) {
                throw new RequestRejectedException(
                        "The request was rejected because the URL was not normalized.");
            }
        }
        String uri = request.getRequestURI();
        for (int i = 0; i < uri.length(); i++) {
            char c = uri.charAt(i);
            if (c < ' ' || c > '~') {
                throw new RequestRejectedException(
                        "The requestURI was rejected because it can only contain printable ASCII"
                                + " characters.");
            }
        }
        return new FirewalledRequest(request);
    }

    private static void rejectIfContains(String value, List<String> blocklist) {
        if (value == null) {
            return;
        }
        for (String token : blocklist) {
            if (value.contains(token)) {
                throw new RequestRejectedException(
                        "The request was rejected because the URL contained a potentially"
                                + " malicious String \""
                                + token
                                + "\"");
            }
        }
    }

    private static boolean isNormalized(String path) {
        if (path == null) {
            return true;
        }
        for (int i = path.length(); i > 0; ) {
            int slash = path.lastIndexOf('/', i - 1);
            int gap = i - slash;
            if (gap == 2 && path.charAt(slash + 1) == '.') {
                return false;
            }
            if (gap == 3 && path.charAt(slash + 1) == '.' && path.charAt(slash + 2) == '.') {
                return false;
            }
            i = slash;
        }
        return true;
    }

    private final class FirewalledRequest extends HttpServletRequestWrapper {

        FirewalledRequest(HttpServletRequest request) {
            super(request);
        }

        private void checkHeaderName(String name) {
            if (!allowedHeaderNames.test(name)) {
                throw new RequestRejectedException(
                        "The request was rejected because the header name \""
                                + name
                                + "\" is not allowed.");
            }
        }

        private String checkHeaderValue(String name, String value) {
            if (value != null && !allowedHeaderValues.test(value)) {
                throw new RequestRejectedException(
                        "The request was rejected because the header: \""
                                + name
                                + " \" has a value \""
                                + value
                                + "\" that is not allowed.");
            }
            return value;
        }

        @Override
        public String getHeader(String name) {
            if (name != null) {
                checkHeaderName(name);
            }
            return checkHeaderValue(name, super.getHeader(name));
        }

        @Override
        public long getDateHeader(String name) {
            if (name != null) {
                checkHeaderName(name);
            }
            return super.getDateHeader(name);
        }

        @Override
        public int getIntHeader(String name) {
            if (name != null) {
                checkHeaderName(name);
            }
            return super.getIntHeader(name);
        }

        @Override
        public Enumeration<String> getHeaders(String name) {
            if (name != null) {
                checkHeaderName(name);
            }
            List<String> values = new ArrayList<>();
            Enumeration<String> e = super.getHeaders(name);
            while (e != null && e.hasMoreElements()) {
                values.add(checkHeaderValue(name, e.nextElement()));
            }
            return Collections.enumeration(values);
        }

        @Override
        public Enumeration<String> getHeaderNames() {
            List<String> names = new ArrayList<>();
            Enumeration<String> e = super.getHeaderNames();
            while (e != null && e.hasMoreElements()) {
                String name = e.nextElement();
                checkHeaderName(name);
                names.add(name);
            }
            return Collections.enumeration(names);
        }

        @Override
        public String getParameter(String name) {
            if (name != null && !allowedParameterNames.test(name)) {
                throw new RequestRejectedException(
                        "The request was rejected because the parameter name \""
                                + name
                                + "\" is not allowed.");
            }
            String value = super.getParameter(name);
            if (value != null && !allowedParameterValues.test(value)) {
                throw new RequestRejectedException(
                        "The request was rejected because the parameter: \""
                                + name
                                + " \" has a value \""
                                + value
                                + "\" that is not allowed.");
            }
            return value;
        }

        @Override
        public Map<String, String[]> getParameterMap() {
            Map<String, String[]> map = new LinkedHashMap<>(super.getParameterMap());
            for (Map.Entry<String, String[]> e : map.entrySet()) {
                if (!allowedParameterNames.test(e.getKey())) {
                    throw new RequestRejectedException(
                            "The request was rejected because the parameter name \""
                                    + e.getKey()
                                    + "\" is not allowed.");
                }
                for (String v : e.getValue()) {
                    if (v != null && !allowedParameterValues.test(v)) {
                        throw new RequestRejectedException(
                                "The request was rejected because the parameter: \""
                                        + e.getKey()
                                        + " \" has a value \""
                                        + v
                                        + "\" that is not allowed.");
                    }
                }
            }
            return Collections.unmodifiableMap(map);
        }

        @Override
        public String[] getParameterValues(String name) {
            String[] values = super.getParameterValues(name);
            if (values != null) {
                for (String v : values) {
                    if (v != null && !allowedParameterValues.test(v)) {
                        throw new RequestRejectedException(
                                "The request was rejected because the parameter: \""
                                        + name
                                        + " \" has a value \""
                                        + v
                                        + "\" that is not allowed.");
                    }
                }
            }
            return values;
        }
    }
}
