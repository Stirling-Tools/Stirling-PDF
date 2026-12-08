package stirling.software.proprietary.testsupport.forkb;

import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.ws.rs.core.MultivaluedHashMap;

import stirling.software.common.security.web.FilterChainProxy;
import stirling.software.common.security.web.SecurityFilterChainProvider;
import stirling.software.common.security.web.StrictHttpFirewall;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.testsupport.ReflectionTestUtils;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

import tools.jackson.databind.ObjectMapper;

/**
 * Main's real {@link FilterChainProxy} over one provider's chains, ending in an explicit (method,
 * path) route table; unrouted requests answer 404 as no JAX-RS resource would match.
 */
public final class ServletHarness {

    /** One routed endpoint, called with whatever request the security filters passed on. */
    @FunctionalInterface
    public interface Handler {
        void handle(HttpServletRequest request, HttpServletResponse response) throws Exception;
    }

    private final FilterChainProxy proxy = new FilterChainProxy();
    private final Map<String, Handler> routes = new LinkedHashMap<>();

    public ServletHarness(SecurityFilterChainProvider provider) {
        ReflectionTestUtils.setField(proxy, "providers", Instances.of(provider));
        ReflectionTestUtils.setField(proxy, "firewalls", Instances.<StrictHttpFirewall>of(null));
    }

    public ServletHarness route(String method, String path, Handler handler) {
        routes.put(method + " " + path, handler);
        return this;
    }

    public MockHttpServletResponse send(MockHttpServletRequest request)
            throws IOException, ServletException {
        MockHttpServletResponse response = new MockHttpServletResponse();
        FilterChain terminal = this::dispatch;
        List<Filter> filters = List.of(proxy);
        Filters.run(filters, request, response, terminal);
        return response;
    }

    private void dispatch(ServletRequest req, ServletResponse res)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        Handler handler = routes.get(request.getMethod() + " " + request.getRequestURI());
        if (handler == null) {
            response.setStatus(404);
            return;
        }
        try {
            handler.handle(request, response);
        } catch (IOException | ServletException | RuntimeException e) {
            throw e;
        } catch (Exception e) {
            throw new ServletException(e);
        }
    }

    /** A request with a JSON body and optional headers. */
    public static MockHttpServletRequest json(String method, String path, String body) {
        MockHttpServletRequest request = new MockHttpServletRequest(method, path);
        request.setContentType("application/json");
        if (body != null) {
            request.setContent(body.getBytes(StandardCharsets.UTF_8));
        }
        return request;
    }

    /** The request's headers as the JAX-RS view a resource method receives. */
    public static jakarta.ws.rs.core.HttpHeaders jaxrsHeaders(HttpServletRequest request) {
        MultivaluedHashMap<String, String> map = new MultivaluedHashMap<>();
        for (String name : Collections.list(request.getHeaderNames())) {
            map.put(name, new ArrayList<>(Collections.list(request.getHeaders(name))));
        }
        jakarta.ws.rs.core.HttpHeaders headers = mock(jakarta.ws.rs.core.HttpHeaders.class);
        lenient().when(headers.getRequestHeaders()).thenReturn(map);
        lenient()
                .when(headers.getHeaderString(org.mockito.ArgumentMatchers.anyString()))
                .thenAnswer(i -> request.getHeader(i.getArgument(0)));
        return headers;
    }

    /** Writes a resource's {@link ResponseEntity} the way the JSON body writer would. */
    public static void write(
            HttpServletResponse response, ResponseEntity<?> entity, ObjectMapper mapper)
            throws IOException {
        response.setStatus(entity.getStatusCodeValue());
        entity.getHeaders()
                .forEach((name, values) -> values.forEach(v -> response.addHeader(name, v)));
        writeBody(response, entity.getBody(), mapper);
    }

    /** Writes a JAX-RS {@link jakarta.ws.rs.core.Response} (e.g. from an exception mapper). */
    public static void write(
            HttpServletResponse response, jakarta.ws.rs.core.Response entity, ObjectMapper mapper)
            throws IOException {
        response.setStatus(entity.getStatus());
        writeBody(response, entity.getEntity(), mapper);
    }

    private static void writeBody(HttpServletResponse response, Object body, ObjectMapper mapper)
            throws IOException {
        if (body == null) {
            return;
        }
        if (response.getContentType() == null) {
            response.setContentType("application/json");
        }
        String text = body instanceof String s ? s : mapper.writeValueAsString(body);
        response.getOutputStream().write(text.getBytes(StandardCharsets.UTF_8));
    }
}
