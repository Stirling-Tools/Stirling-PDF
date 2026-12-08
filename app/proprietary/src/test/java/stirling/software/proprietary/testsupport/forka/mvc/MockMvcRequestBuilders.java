package stirling.software.proprietary.testsupport.forka.mvc;

/** Static request factories mirroring Spring's MockMvcRequestBuilders. */
public final class MockMvcRequestBuilders {

    private MockMvcRequestBuilders() {}

    public static MockHttpServletRequestBuilder get(String uri, Object... vars) {
        return new MockHttpServletRequestBuilder("GET", uri, vars);
    }

    public static MockHttpServletRequestBuilder post(String uri, Object... vars) {
        return new MockHttpServletRequestBuilder("POST", uri, vars);
    }

    public static MockHttpServletRequestBuilder put(String uri, Object... vars) {
        return new MockHttpServletRequestBuilder("PUT", uri, vars);
    }

    public static MockHttpServletRequestBuilder patch(String uri, Object... vars) {
        return new MockHttpServletRequestBuilder("PATCH", uri, vars);
    }

    public static MockHttpServletRequestBuilder delete(String uri, Object... vars) {
        return new MockHttpServletRequestBuilder("DELETE", uri, vars);
    }

    public static MockHttpServletRequestBuilder head(String uri, Object... vars) {
        return new MockHttpServletRequestBuilder("HEAD", uri, vars);
    }

    public static MockHttpServletRequestBuilder request(String method, String uri, Object... vars) {
        return new MockHttpServletRequestBuilder(method, uri, vars);
    }

    /** Multipart POST; add parts with {@code file(...)} and fields with {@code param(...)}. */
    public static MockHttpServletRequestBuilder multipart(String uri, Object... vars) {
        MockHttpServletRequestBuilder b = new MockHttpServletRequestBuilder("POST", uri, vars);
        b.multipart = true;
        return b;
    }
}
