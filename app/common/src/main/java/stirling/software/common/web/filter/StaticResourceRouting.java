package stirling.software.common.web.filter;

import java.io.IOException;
import java.lang.reflect.Field;
import java.net.MalformedURLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;

import org.jboss.resteasy.reactive.server.core.Deployment;
import org.jboss.resteasy.reactive.server.mapping.RequestMapper;

import io.quarkus.arc.Arc;
import io.quarkus.resteasy.reactive.server.runtime.ResteasyReactiveRecorder;
import io.undertow.servlet.handlers.DefaultServlet;

import jakarta.servlet.ServletConfig;
import jakarta.servlet.ServletContext;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.security.web.RequestMatcher;
import stirling.software.common.web.mvc.WebMvcConfigurer;
import stirling.software.common.web.resource.ResourceHandlerRegistry;
import stirling.software.common.web.resource.StaticResourceServer;

/**
 * Sends requests no REST resource class can take, and GET/HEAD for existing static files, to
 * Undertow's default servlet. Quarkus's REST servlet filter NPEs on unmatched paths instead.
 */
@Slf4j
public final class StaticResourceRouting {

    private static volatile RequestMapper<?> mapper;
    private static volatile boolean unavailable;
    private static volatile DefaultServlet servlet;
    private static volatile StaticResourceServer resources;

    private StaticResourceRouting() {}

    /** True when the request was forwarded to the default servlet. */
    public static boolean forwardIfStatic(HttpServletRequest request, HttpServletResponse response)
            throws IOException, ServletException {
        String path = RequestMatcher.pathWithinApplication(request);
        boolean read = "GET".equals(request.getMethod()) || "HEAD".equals(request.getMethod());
        boolean rest = hasRestMatch(path);
        // Spring tried controllers before resources: a literal GET route (/index.html) wins
        boolean literalRoute = read && literalGetPaths().contains(path);
        if (read
                && !literalRoute
                && (isFileLike(path) || !rest)
                && resources().exists(request, path)) {
            return resources().handle(request, response, path);
        }
        if (!(read && !literalRoute && isStaticFile(request, path)) && rest) {
            return false;
        }
        defaultServlet(request).service(request, response);
        return true;
    }

    // Handlers registered by WebMvcConfigurer beans (Spring's addResourceHandlers)
    private static StaticResourceServer resources() {
        StaticResourceServer r = resources;
        if (r == null) {
            synchronized (StaticResourceRouting.class) {
                r = resources;
                if (r == null) {
                    ResourceHandlerRegistry registry = new ResourceHandlerRegistry();
                    for (WebMvcConfigurer c :
                            Arc.container()
                                    .select(
                                            WebMvcConfigurer.class,
                                            jakarta.enterprise.inject.Any.Literal.INSTANCE)) {
                        c.addResourceHandlers(registry);
                    }
                    r = new StaticResourceServer(registry.getRegistrations());
                    resources = r;
                }
            }
        }
        return r;
    }

    private static volatile java.util.Set<String> literalGetPaths;

    private static java.util.Set<String> literalGetPaths() {
        java.util.Set<String> paths = literalGetPaths;
        if (paths == null) {
            java.util.Set<String> found = new java.util.HashSet<>();
            for (stirling.software.common.web.EndpointRegistry.Endpoint e :
                    Arc.container()
                            .instance(stirling.software.common.web.EndpointRegistry.class)
                            .get()
                            .getEndpoints()) {
                if (e.httpMethods().contains("GET") && e.path().indexOf('{') < 0) {
                    found.add(e.path());
                }
            }
            paths = java.util.Set.copyOf(found);
            literalGetPaths = paths;
        }
        return paths;
    }

    private static boolean isFileLike(String path) {
        int slash = path.lastIndexOf('/');
        return !path.endsWith("/") && path.indexOf('.', slash) >= 0;
    }

    // A forward would re-enter Quarkus's REST filter, so call Undertow's file servlet directly.
    private static DefaultServlet defaultServlet(HttpServletRequest request)
            throws ServletException {
        DefaultServlet s = servlet;
        if (s == null) {
            synchronized (StaticResourceRouting.class) {
                s = servlet;
                if (s == null) {
                    ServletContext context = request.getServletContext();
                    s = new DefaultServlet();
                    s.init(
                            new ServletConfig() {
                                @Override
                                public String getServletName() {
                                    return "stirling-static";
                                }

                                @Override
                                public ServletContext getServletContext() {
                                    return context;
                                }

                                @Override
                                public String getInitParameter(String name) {
                                    return null;
                                }

                                @Override
                                public Enumeration<String> getInitParameterNames() {
                                    return Collections.emptyEnumeration();
                                }
                            });
                    servlet = s;
                }
            }
        }
        return s;
    }

    // Files only: a trailing slash or extensionless segment is left to REST (SPA routes).
    private static boolean isStaticFile(HttpServletRequest request, String path) {
        int slash = path.lastIndexOf('/');
        if (path.endsWith("/") || path.indexOf('.', slash) < 0) {
            return false;
        }
        try {
            return request.getServletContext().getResource(path) != null;
        } catch (MalformedURLException e) {
            return false;
        }
    }

    private static boolean hasRestMatch(String path) {
        RequestMapper<?> m = mapper();
        return m == null || m.map(path) != null;
    }

    private static RequestMapper<?> mapper() {
        RequestMapper<?> m = mapper;
        if (m != null || unavailable) {
            return m;
        }
        synchronized (StaticResourceRouting.class) {
            if (mapper == null && !unavailable) {
                try {
                    Deployment deployment = ResteasyReactiveRecorder.getCurrentDeployment();
                    Field field = Deployment.class.getDeclaredField("classMappers");
                    field.setAccessible(true);
                    @SuppressWarnings({"unchecked", "rawtypes"})
                    ArrayList<RequestMapper.RequestPath<Object>> paths =
                            (ArrayList) field.get(deployment);
                    mapper = new RequestMapper<>(paths);
                } catch (ReflectiveOperationException | RuntimeException e) {
                    log.warn("REST route table unavailable; static fallback disabled", e);
                    unavailable = true;
                }
            }
            return mapper;
        }
    }
}
