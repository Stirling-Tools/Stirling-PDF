package stirling.software.common.web.mvc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintWriter;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import jakarta.annotation.Priority;
import jakarta.enterprise.inject.Any;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.servlet.AsyncEvent;
import jakarta.servlet.AsyncListener;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletOutputStream;
import jakarta.servlet.WriteListener;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletResponseWrapper;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerRequestFilter;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.container.ContainerResponseFilter;
import jakarta.ws.rs.container.ResourceInfo;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;
import jakarta.ws.rs.ext.Provider;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.util.Annotations;
import stirling.software.common.web.HttpStatus;

/**
 * Runs Spring-style {@link HandlerInterceptor}s registered by {@link WebMvcConfigurer} beans:
 * preHandle once the resource method is matched, postHandle before the body is written,
 * afterCompletion when the servlet request ends (see {@link #dispatch}).
 */
@Slf4j
@Provider
@Priority(jakarta.ws.rs.Priorities.USER + 500)
public class HandlerInterceptorBridge implements ContainerRequestFilter, ContainerResponseFilter {

    private static final String APPLIED = HandlerInterceptorBridge.class.getName() + ".APPLIED";
    private static final String HANDLER = HandlerMapping.BEST_MATCHING_HANDLER_ATTRIBUTE;

    @Inject @Any Instance<WebMvcConfigurer> configurers;

    @Context ResourceInfo resourceInfo;
    @Context UriInfo uriInfo;
    @Context HttpServletRequest servletRequest;
    @Context HttpServletResponse servletResponse;

    private volatile List<InterceptorRegistration> registrations;

    private List<InterceptorRegistration> registrations() {
        List<InterceptorRegistration> list = registrations;
        if (list == null) {
            synchronized (this) {
                if (registrations == null) {
                    InterceptorRegistry registry = new InterceptorRegistry();
                    for (WebMvcConfigurer c : configurers) {
                        c.addInterceptors(registry);
                    }
                    registrations = registry.getRegistrations();
                }
                list = registrations;
            }
        }
        return list;
    }

    @Override
    public void filter(ContainerRequestContext ctx) throws IOException {
        Method method = resourceInfo.getResourceMethod();
        if (method == null || servletRequest == null) {
            return;
        }
        Class<?> beanType = Annotations.userClass(resourceInfo.getResourceClass());
        HandlerMethod handler = new HandlerMethod(beanType, method);
        servletRequest.setAttribute(HANDLER, handler);
        servletRequest.setAttribute(
                HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, pattern(beanType, method));
        Map<String, String> vars = new LinkedHashMap<>();
        uriInfo.getPathParameters().forEach((k, v) -> vars.put(k, v.isEmpty() ? null : v.get(0)));
        servletRequest.setAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE, vars);

        String path = pathWithinApplication(servletRequest);
        List<HandlerInterceptor> applied = new ArrayList<>();
        servletRequest.setAttribute(APPLIED, applied);
        for (InterceptorRegistration r : registrations()) {
            if (!r.matches(path)) {
                continue;
            }
            CapturingResponse capture = new CapturingResponse(servletResponse);
            boolean proceed;
            try {
                proceed = r.getInterceptor().preHandle(servletRequest, capture, handler);
            } catch (IOException | RuntimeException e) {
                throw e;
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
            if (!proceed) {
                ctx.abortWith(capture.toResponse(servletRequest));
                return;
            }
            capture.replayHeaders();
            applied.add(r.getInterceptor());
        }
    }

    @Override
    public void filter(ContainerRequestContext req, ContainerResponseContext res) {
        if (servletRequest == null) {
            return;
        }
        @SuppressWarnings("unchecked")
        List<HandlerInterceptor> applied =
                (List<HandlerInterceptor>) servletRequest.getAttribute(APPLIED);
        Object handler = servletRequest.getAttribute(HANDLER);
        if (applied == null) {
            return;
        }
        for (int i = applied.size() - 1; i >= 0; i--) {
            try {
                applied.get(i).postHandle(servletRequest, servletResponse, handler, null);
            } catch (Exception e) {
                throw e instanceof RuntimeException re ? re : new IllegalStateException(e);
            }
        }
    }

    /** Runs the rest of the servlet chain, then afterCompletion (deferred until async ends). */
    public static void dispatch(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        Exception failure = null;
        try {
            chain.doFilter(request, response);
        } catch (IOException | ServletException | RuntimeException e) {
            failure = e;
            throw e;
        } finally {
            if (request.isAsyncStarted()) {
                started(request, response);
                Exception f = failure;
                request.getAsyncContext()
                        .addListener(
                                new AsyncListener() {
                                    @Override
                                    public void onComplete(AsyncEvent event) {
                                        complete(request, response, f);
                                    }

                                    @Override
                                    public void onTimeout(AsyncEvent event) {}

                                    @Override
                                    public void onError(AsyncEvent event) {}

                                    @Override
                                    public void onStartAsync(AsyncEvent event) {}
                                });
            } else {
                complete(request, response, failure);
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static void started(HttpServletRequest request, HttpServletResponse response) {
        List<HandlerInterceptor> applied = (List<HandlerInterceptor>) request.getAttribute(APPLIED);
        if (applied == null) return;
        Object handler = request.getAttribute(HANDLER);
        for (int i = applied.size() - 1; i >= 0; i--) {
            if (applied.get(i) instanceof AsyncHandlerInterceptor async) {
                try {
                    async.afterConcurrentHandlingStarted(request, response, handler);
                } catch (Exception e) {
                    log.error("afterConcurrentHandlingStarted threw exception", e);
                }
            }
        }
    }

    @SuppressWarnings("unchecked")
    static void complete(
            HttpServletRequest request, HttpServletResponse response, Exception failure) {
        List<HandlerInterceptor> applied = (List<HandlerInterceptor>) request.getAttribute(APPLIED);
        if (applied == null) return;
        request.removeAttribute(APPLIED);
        Object handler = request.getAttribute(HANDLER);
        for (int i = applied.size() - 1; i >= 0; i--) {
            try {
                applied.get(i).afterCompletion(request, response, handler, failure);
            } catch (Exception e) {
                log.error("HandlerInterceptor.afterCompletion threw exception", e);
            }
        }
    }

    static String pathWithinApplication(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String ctx = request.getContextPath();
        if (ctx != null && !ctx.isEmpty() && uri.startsWith(ctx)) {
            uri = uri.substring(ctx.length());
        }
        return uri.isEmpty() ? "/" : uri;
    }

    /**
     * {@code class @Path + method @Path} with regex constraints stripped, as Spring reported it.
     */
    static String pattern(Class<?> type, Method method) {
        Path classPath = type.getAnnotation(Path.class);
        Path methodPath = method.getAnnotation(Path.class);
        String joined =
                join(
                        classPath == null ? "" : classPath.value(),
                        methodPath == null ? "" : methodPath.value());
        return joined.replaceAll("\\{\\s*([A-Za-z0-9_.-]+)\\s*:[^}]*}", "{$1}");
    }

    private static String join(String a, String b) {
        String left = a.endsWith("/") ? a.substring(0, a.length() - 1) : a;
        String right = b.isEmpty() || b.startsWith("/") ? b : "/" + b;
        String out = left + right;
        return out.startsWith("/") ? out : "/" + out;
    }

    /**
     * Buffers what preHandle writes. On {@code false} it becomes the response; on {@code true}
     * headers are copied through and the body (normally empty) is dropped.
     */
    public static final class CapturingResponse extends HttpServletResponseWrapper {
        private final HttpServletResponse target;
        private final Map<String, List<String>> headers = new LinkedHashMap<>();
        private final ByteArrayOutputStream body = new ByteArrayOutputStream();
        private int status = 200;
        private boolean errorSent;
        private String errorMessage;
        private String contentType;
        private PrintWriter writer;

        public CapturingResponse(HttpServletResponse target) {
            super(target);
            this.target = target;
        }

        @Override
        public void setStatus(int sc) {
            status = sc;
        }

        @Override
        public int getStatus() {
            return status;
        }

        @Override
        public void sendError(int sc) {
            sendError(sc, null);
        }

        @Override
        public void sendError(int sc, String msg) {
            status = sc;
            errorSent = true;
            errorMessage = msg;
        }

        @Override
        public void sendRedirect(String location) {
            status = 302;
            setHeader("Location", location);
        }

        @Override
        public void setHeader(String name, String value) {
            List<String> l = new ArrayList<>();
            l.add(value);
            headers.put(name, l);
        }

        @Override
        public void addHeader(String name, String value) {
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
        public void setDateHeader(String name, long date) {
            setHeader(
                    name,
                    java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME.format(
                            java.time.ZonedDateTime.ofInstant(
                                    Instant.ofEpochMilli(date), java.time.ZoneOffset.UTC)));
        }

        @Override
        public boolean containsHeader(String name) {
            return headers.containsKey(name) || target.containsHeader(name);
        }

        @Override
        public String getHeader(String name) {
            List<String> l = headers.get(name);
            return l == null || l.isEmpty() ? target.getHeader(name) : l.get(0);
        }

        @Override
        public void setContentType(String type) {
            contentType = type;
        }

        @Override
        public String getContentType() {
            return contentType;
        }

        @Override
        public void addCookie(jakarta.servlet.http.Cookie cookie) {
            target.addCookie(cookie);
        }

        @Override
        public boolean isCommitted() {
            return false;
        }

        @Override
        public ServletOutputStream getOutputStream() {
            return new ServletOutputStream() {
                @Override
                public boolean isReady() {
                    return true;
                }

                @Override
                public void setWriteListener(WriteListener listener) {}

                @Override
                public void write(int b) {
                    body.write(b);
                }

                @Override
                public void write(byte[] b, int off, int len) {
                    body.write(b, off, len);
                }
            };
        }

        @Override
        public PrintWriter getWriter() {
            if (writer == null) {
                writer =
                        new PrintWriter(
                                new java.io.OutputStreamWriter(body, StandardCharsets.UTF_8), true);
            }
            return writer;
        }

        void replayHeaders() {
            headers.forEach((name, values) -> values.forEach(v -> target.addHeader(name, v)));
        }

        public Response toResponse(HttpServletRequest request) {
            if (writer != null) writer.flush();
            Response.ResponseBuilder rb = Response.status(status);
            headers.forEach((name, values) -> values.forEach(v -> rb.header(name, v)));
            if (body.size() > 0) {
                if (contentType != null) rb.type(contentType);
                rb.entity(body.toByteArray());
            } else if (errorSent) {
                // Spring Boot's /error JSON for a bare sendError
                HttpStatus resolved = HttpStatus.resolve(status);
                String error = resolved == null ? "" : resolved.getReasonPhrase();
                String json =
                        "{\"timestamp\":\""
                                + Instant.now()
                                + "\",\"status\":"
                                + status
                                + ",\"error\":\""
                                + error
                                + "\",\"path\":\""
                                + request.getRequestURI().replace("\"", "%22")
                                + "\"}";
                rb.type("application/json").entity(json.getBytes(StandardCharsets.UTF_8));
            }
            return rb.build();
        }
    }
}
