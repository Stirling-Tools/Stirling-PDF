package stirling.software.common.web;

import java.util.Locale;
import java.util.Objects;

/** An HTTP method; equal by name. */
public final class HttpMethod {

    public static final HttpMethod GET = new HttpMethod("GET");
    public static final HttpMethod HEAD = new HttpMethod("HEAD");
    public static final HttpMethod POST = new HttpMethod("POST");
    public static final HttpMethod PUT = new HttpMethod("PUT");
    public static final HttpMethod PATCH = new HttpMethod("PATCH");
    public static final HttpMethod DELETE = new HttpMethod("DELETE");
    public static final HttpMethod OPTIONS = new HttpMethod("OPTIONS");
    public static final HttpMethod TRACE = new HttpMethod("TRACE");

    private final String name;

    private HttpMethod(String name) {
        this.name = name;
    }

    public static HttpMethod valueOf(String method) {
        String upper = method.toUpperCase(Locale.ROOT);
        for (HttpMethod m : values()) {
            if (m.name.equals(upper)) return m;
        }
        return new HttpMethod(upper);
    }

    public static HttpMethod[] values() {
        return new HttpMethod[] {GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS, TRACE};
    }

    public String name() {
        return name;
    }

    public boolean matches(String method) {
        return name.equals(method);
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof HttpMethod other && name.equals(other.name);
    }

    @Override
    public int hashCode() {
        return Objects.hash(name);
    }

    @Override
    public String toString() {
        return name;
    }
}
