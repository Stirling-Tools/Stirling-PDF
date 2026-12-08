package stirling.software.proprietary.testsupport.forka.mvc;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.annotation.Annotation;
import java.lang.reflect.Array;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Parameter;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jboss.resteasy.reactive.RestCookie;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestHeader;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.RestQuery;
import org.jboss.resteasy.reactive.RestResponse;
import org.jboss.resteasy.reactive.multipart.FileUpload;
import org.jboss.resteasy.reactive.server.ServerExceptionMapper;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.CookieParam;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.FormParam;
import jakarta.ws.rs.HeaderParam;
import jakarta.ws.rs.HttpMethod;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.Response;

import stirling.software.common.io.Resource;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.common.web.StreamingResponseBody;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JavaType;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Test-side stand-in for Spring's standalone MockMvc over JAX-RS resources: routes by {@code @Path}
 * and HTTP method, binds Quarkus REST parameters, applies {@code @ServerExceptionMapper}s.
 */
public final class MockMvc {

    static final ObjectMapper JSON =
            JsonMapper.builder().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();

    private final List<Route> routes = new ArrayList<>();
    private final List<Object> advice = new ArrayList<>();

    MockMvc(List<Object> controllers, List<Object> advice) {
        this.advice.addAll(advice);
        for (Object c : controllers) {
            addRoutes(c);
        }
    }

    public static ObjectMapper objectMapper() {
        return JSON;
    }

    private record Route(
            Object target,
            Method method,
            String httpMethod,
            Pattern pattern,
            List<String> vars,
            int literals,
            List<String> consumes,
            List<String> produces) {}

    private void addRoutes(Object controller) {
        Class<?> type = controller.getClass();
        String base = classPath(type);
        for (Method m : allMethods(type)) {
            String http = httpMethod(m);
            if (http == null) {
                continue;
            }
            jakarta.ws.rs.Path p = m.getAnnotation(jakarta.ws.rs.Path.class);
            String full = join(base, p == null ? "" : p.value());
            List<String> vars = new ArrayList<>();
            StringBuilder regex = new StringBuilder();
            int literals = 0;
            Matcher tm =
                    Pattern.compile("\\{\\s*(\\w[\\w.-]*)\\s*(?::\\s*((?:[^{}]|\\{[^{}]*})*))?}")
                            .matcher(full);
            int last = 0;
            while (tm.find()) {
                regex.append(Pattern.quote(full.substring(last, tm.start())));
                literals += tm.start() - last;
                vars.add(tm.group(1));
                regex.append('(')
                        .append(
                                tm.group(2) != null
                                        ? tm.group(2).trim().replaceAll("\\((?!\\?)", "(?:")
                                        : "[^/]+")
                        .append(')');
                last = tm.end();
            }
            regex.append(Pattern.quote(full.substring(last)));
            literals += full.length() - last;
            Consumes c = m.getAnnotation(Consumes.class);
            if (c == null) {
                c = findClassAnnotation(type, Consumes.class);
            }
            Produces pr = m.getAnnotation(Produces.class);
            if (pr == null) {
                pr = findClassAnnotation(type, Produces.class);
            }
            routes.add(
                    new Route(
                            controller,
                            m,
                            http,
                            Pattern.compile(regex + "/?"),
                            vars,
                            literals,
                            c == null ? List.of() : List.of(c.value()),
                            pr == null ? List.of() : List.of(pr.value())));
        }
    }

    private static List<Method> allMethods(Class<?> type) {
        List<Method> out = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Method m : c.getDeclaredMethods()) {
                if (m.isSynthetic() || m.isBridge() || Modifier.isStatic(m.getModifiers())) {
                    continue;
                }
                String sig = m.getName() + List.of(m.getParameterTypes());
                if (seen.add(sig)) {
                    out.add(m);
                }
            }
        }
        return out;
    }

    private static String classPath(Class<?> type) {
        jakarta.ws.rs.Path p = findClassAnnotation(type, jakarta.ws.rs.Path.class);
        return p == null ? "" : p.value();
    }

    private static <A extends Annotation> A findClassAnnotation(Class<?> type, Class<A> a) {
        for (Class<?> c = type; c != null; c = c.getSuperclass()) {
            A found = c.getAnnotation(a);
            if (found != null) {
                return found;
            }
        }
        return null;
    }

    private static String httpMethod(Method m) {
        for (Annotation a : m.getAnnotations()) {
            HttpMethod hm = a.annotationType().getAnnotation(HttpMethod.class);
            if (hm != null) {
                return hm.value();
            }
        }
        return null;
    }

    private static String join(String a, String b) {
        String s = "/" + a + "/" + b;
        s = s.replaceAll("/+", "/");
        if (s.length() > 1 && s.endsWith("/")) {
            s = s.substring(0, s.length() - 1);
        }
        return s;
    }

    public ResultActions perform(MockHttpServletRequestBuilder builder) throws Exception {
        MockHttpServletRequest request = builder.buildRequest();
        MockHttpServletResponse response = new MockHttpServletResponse();
        SecurityContext previous = SecurityContextHolder.getContext();
        if (builder.principal != null) {
            SecurityContext ctx = SecurityContextHolder.createEmptyContext();
            ctx.setAuthentication(
                    builder.principal instanceof Authentication auth
                            ? auth
                            : UsernamePasswordAuthenticationToken.authenticated(
                                    builder.principal.getName(), null, List.of()));
            SecurityContextHolder.setContext(ctx);
        }
        try {
            dispatch(builder, request, response);
        } finally {
            if (builder.principal != null) {
                SecurityContextHolder.setContext(previous);
            }
        }
        return new ResultActions(new MvcResult(request, response));
    }

    private void dispatch(
            MockHttpServletRequestBuilder b,
            MockHttpServletRequest request,
            MockHttpServletResponse response)
            throws Exception {
        String path = URLDecoder.decode(b.path, StandardCharsets.UTF_8);
        Route best = null;
        Matcher bestMatch = null;
        boolean pathMatched = false;
        for (Route r : routes) {
            Matcher m = r.pattern.matcher(path);
            if (!m.matches()) {
                continue;
            }
            pathMatched = true;
            if (!r.httpMethod.equals(b.method)) {
                continue;
            }
            if (!consumesOk(r, b)) {
                continue;
            }
            if (best == null || r.literals > best.literals) {
                best = r;
                bestMatch = m;
            }
        }
        if (best == null) {
            response.setStatus(pathMatched ? 405 : 404);
            return;
        }
        Object result;
        try {
            Object[] args = bindArguments(best, bestMatch, b, request, response);
            best.method.setAccessible(true);
            try {
                result = best.method.invoke(best.target, args);
            } catch (InvocationTargetException e) {
                throw e.getCause() instanceof Exception ex
                        ? ex
                        : new ServletException(e.getCause());
            }
        } catch (BindException e) {
            response.setStatus(400);
            response.getWriter().write(e.getMessage() == null ? "" : e.getMessage());
            return;
        } catch (Exception e) {
            handleException(e, best, request, response);
            return;
        }
        if (best.method.getReturnType() == void.class) {
            if (!response.isCommitted()
                    && response.getStatus() == 200
                    && response.getContentAsByteArray().length == 0) {
                response.setStatus(204);
            }
            return;
        }
        writeResult(result, best.produces, response);
    }

    private static boolean consumesOk(Route r, MockHttpServletRequestBuilder b) {
        if (r.consumes.isEmpty()) {
            return true;
        }
        String ct =
                b.contentType != null
                        ? b.contentType
                        : (b.multipart ? "multipart/form-data" : null);
        if (ct == null) {
            return true;
        }
        String base = ct.split(";")[0].trim().toLowerCase(Locale.ROOT);
        for (String c : r.consumes) {
            for (String one : c.split(",")) {
                String cb = one.split(";")[0].trim().toLowerCase(Locale.ROOT);
                if (cb.equals("*/*")
                        || cb.equals(base)
                        || (cb.endsWith("/*")
                                && base.startsWith(cb.substring(0, cb.length() - 1)))) {
                    return true;
                }
            }
        }
        return false;
    }

    static final class BindException extends Exception {
        BindException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    private Object[] bindArguments(
            Route route,
            Matcher match,
            MockHttpServletRequestBuilder b,
            MockHttpServletRequest request,
            MockHttpServletResponse response)
            throws BindException {
        Parameter[] ps = route.method.getParameters();
        Object[] args = new Object[ps.length];
        for (int i = 0; i < ps.length; i++) {
            args[i] =
                    bindOne(
                            ps[i],
                            ps[i].getType(),
                            ps[i].getParameterizedType(),
                            ps[i].getAnnotations(),
                            ps[i].getName(),
                            route,
                            match,
                            b,
                            request,
                            response);
        }
        validateParameters(route, args);
        return args;
    }

    private Object bindOne(
            Object element,
            Class<?> type,
            Type generic,
            Annotation[] anns,
            String name,
            Route route,
            Matcher match,
            MockHttpServletRequestBuilder b,
            MockHttpServletRequest request,
            MockHttpServletResponse response)
            throws BindException {
        String def = null;
        for (Annotation a : anns) {
            if (a instanceof DefaultValue d) {
                def = d.value();
            }
        }
        for (Annotation a : anns) {
            if (a instanceof RestPath rp) {
                return pathValue(nameOr(rp.value(), name), type, route, match);
            }
            if (a instanceof PathParam pp) {
                return pathValue(pp.value(), type, route, match);
            }
            if (a instanceof RestQuery rq) {
                return convertAll(b.params.get(nameOr(rq.value(), name)), def, type, generic);
            }
            if (a instanceof QueryParam qp) {
                return convertAll(b.params.get(qp.value()), def, type, generic);
            }
            if (a instanceof RestForm rf) {
                return formValue(nameOr(rf.value(), name), def, type, generic, b);
            }
            if (a instanceof FormParam fp) {
                return formValue(fp.value(), def, type, generic, b);
            }
            if (a instanceof RestHeader rh) {
                return convertAll(b.headers.get(nameOr(rh.value(), name)), def, type, generic);
            }
            if (a instanceof HeaderParam hp) {
                return convertAll(headerValues(b, hp.value()), def, type, generic);
            }
            if (a instanceof RestCookie rc) {
                return convertAll(cookieValues(b, nameOr(rc.value(), name)), def, type, generic);
            }
            if (a instanceof CookieParam cp) {
                return convertAll(cookieValues(b, cp.value()), def, type, generic);
            }
            if (a instanceof BeanParam) {
                return bean(type, route, match, b, request, response);
            }
            if (a instanceof Context) {
                return context(type, request, response);
            }
        }
        if (HttpServletRequest.class.isAssignableFrom(type)
                || HttpServletResponse.class.isAssignableFrom(type)) {
            return context(type, request, response);
        }
        if (element instanceof Field) {
            return null;
        }
        if (isFormBean(type)
                && (b.multipart
                        || b.contentType == null
                        || b.contentType.startsWith("application/x-www-form-urlencoded"))) {
            return bean(type, route, match, b, request, response);
        }
        if (b.content == null || b.content.length == 0) {
            return null;
        }
        if (type == String.class) {
            return new String(b.content, StandardCharsets.UTF_8);
        }
        if (type == byte[].class) {
            return b.content;
        }
        try {
            JavaType jt = JSON.getTypeFactory().constructType(generic);
            return JSON.readValue(b.content, jt);
        } catch (RuntimeException e) {
            throw new BindException("Malformed JSON body: " + e.getMessage(), e);
        }
    }

    private static String nameOr(String value, String fallback) {
        return value == null || value.isEmpty() ? fallback : value;
    }

    private static List<String> headerValues(MockHttpServletRequestBuilder b, String name) {
        for (Map.Entry<String, List<String>> e : b.headers.entrySet()) {
            if (e.getKey().equalsIgnoreCase(name)) {
                return e.getValue();
            }
        }
        if ("Content-Type".equalsIgnoreCase(name) && b.contentType != null) {
            return List.of(b.contentType);
        }
        return null;
    }

    private static List<String> cookieValues(MockHttpServletRequestBuilder b, String name) {
        List<String> out = new ArrayList<>();
        b.cookies.forEach(
                c -> {
                    if (c.getName().equals(name)) {
                        out.add(c.getValue());
                    }
                });
        return out.isEmpty() ? null : out;
    }

    private static boolean isFormBean(Class<?> type) {
        if (type.isPrimitive() || type.getName().startsWith("java.")) {
            return false;
        }
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) {
                if (f.isAnnotationPresent(RestForm.class)
                        || f.isAnnotationPresent(FormParam.class)) {
                    return true;
                }
            }
        }
        return false;
    }

    private Object bean(
            Class<?> type,
            Route route,
            Matcher match,
            MockHttpServletRequestBuilder b,
            MockHttpServletRequest request,
            MockHttpServletResponse response)
            throws BindException {
        try {
            var ctor = type.getDeclaredConstructor();
            ctor.setAccessible(true);
            Object bean = ctor.newInstance();
            for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
                for (Field f : c.getDeclaredFields()) {
                    if (Modifier.isStatic(f.getModifiers()) || f.getAnnotations().length == 0) {
                        continue;
                    }
                    Object v =
                            bindOne(
                                    f,
                                    f.getType(),
                                    f.getGenericType(),
                                    f.getAnnotations(),
                                    f.getName(),
                                    route,
                                    match,
                                    b,
                                    request,
                                    response);
                    if (v != null) {
                        f.setAccessible(true);
                        f.set(bean, v);
                    }
                }
            }
            return bean;
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("Cannot build form bean " + type, e);
        }
    }

    private static Object context(
            Class<?> type, MockHttpServletRequest request, MockHttpServletResponse response) {
        if (type.isInstance(request)) {
            return request;
        }
        if (type.isInstance(response)) {
            return response;
        }
        return null;
    }

    private static Object pathValue(String name, Class<?> type, Route route, Matcher match)
            throws BindException {
        int idx = route.vars.indexOf(name);
        if (idx < 0) {
            return null;
        }
        return convert(match.group(idx + 1), type, type);
    }

    private Object formValue(
            String name, String def, Class<?> type, Type generic, MockHttpServletRequestBuilder b)
            throws BindException {
        List<MultipartFile> files = b.files.get(name);
        Class<?> elem = elementType(type, generic);
        boolean fileType =
                FileUpload.class.isAssignableFrom(elem)
                        || MultipartFile.class.isAssignableFrom(elem)
                        || elem == InputStream.class
                        || elem == byte[].class && !type.isArray();
        if (fileType || (files != null && !b.params.containsKey(name))) {
            if (files == null || files.isEmpty()) {
                return collection(type)
                        ? new ArrayList<>()
                        : type.isArray() ? Array.newInstance(elem, 0) : null;
            }
            if (type.isArray()) {
                Object arr = Array.newInstance(elem, files.size());
                for (int i = 0; i < files.size(); i++) {
                    Array.set(arr, i, files.get(i));
                }
                return arr;
            }
            if (collection(type)) {
                return new ArrayList<>(files);
            }
            MultipartFile f = files.get(0);
            if (type == byte[].class) {
                try {
                    return f.getBytes();
                } catch (java.io.IOException e) {
                    throw new BindException(e.getMessage(), e);
                }
            }
            if (type == String.class) {
                try {
                    return new String(f.getBytes(), StandardCharsets.UTF_8);
                } catch (java.io.IOException e) {
                    throw new BindException(e.getMessage(), e);
                }
            }
            return f;
        }
        return convertAll(b.params.get(name), def, type, generic);
    }

    private static boolean collection(Class<?> type) {
        return Collection.class.isAssignableFrom(type);
    }

    private static Class<?> elementType(Class<?> type, Type generic) {
        if (type.isArray()) {
            return type.getComponentType();
        }
        if ((collection(type) || type == Optional.class)
                && generic instanceof ParameterizedType pt
                && pt.getActualTypeArguments()[0] instanceof Class<?> c) {
            return c;
        }
        return type;
    }

    private static Object convertAll(List<String> values, String def, Class<?> type, Type generic)
            throws BindException {
        List<String> vs = values;
        if ((vs == null || vs.isEmpty()) && def != null) {
            vs = List.of(def);
        }
        Class<?> elem = elementType(type, generic);
        if (collection(type)) {
            Collection<Object> out =
                    Set.class.isAssignableFrom(type) ? new LinkedHashSet<>() : new ArrayList<>();
            if (vs != null) {
                for (String v : vs) {
                    out.add(convert(v, elem, elem));
                }
            }
            return out;
        }
        if (type == Optional.class) {
            return vs == null || vs.isEmpty()
                    ? Optional.empty()
                    : Optional.ofNullable(convert(vs.get(0), elem, elem));
        }
        if (vs == null || vs.isEmpty()) {
            return type.isPrimitive() ? primitiveDefault(type) : null;
        }
        return convert(vs.get(0), type, type);
    }

    private static Object primitiveDefault(Class<?> type) {
        if (type == boolean.class) {
            return false;
        }
        if (type == char.class) {
            return '\0';
        }
        return convertUnchecked("0", type);
    }

    private static Object convertUnchecked(String raw, Class<?> type) {
        try {
            return convert(raw, type, type);
        } catch (BindException e) {
            throw new IllegalStateException(e);
        }
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    static Object convert(String raw, Class<?> type, Type generic) throws BindException {
        try {
            if (raw == null || type == String.class || type == Object.class) {
                return raw;
            }
            if (type == int.class || type == Integer.class) {
                return Integer.valueOf(raw.trim());
            }
            if (type == long.class || type == Long.class) {
                return Long.valueOf(raw.trim());
            }
            if (type == boolean.class || type == Boolean.class) {
                return Boolean.valueOf(raw.trim());
            }
            if (type == double.class || type == Double.class) {
                return Double.valueOf(raw.trim());
            }
            if (type == float.class || type == Float.class) {
                return Float.valueOf(raw.trim());
            }
            if (type == short.class || type == Short.class) {
                return Short.valueOf(raw.trim());
            }
            if (type == UUID.class) {
                return UUID.fromString(raw.trim());
            }
            if (type.isEnum()) {
                try {
                    return Enum.valueOf((Class) type, raw);
                } catch (IllegalArgumentException e) {
                    for (Object c : type.getEnumConstants()) {
                        if (((Enum<?>) c).name().equalsIgnoreCase(raw)) {
                            return c;
                        }
                    }
                    throw e;
                }
            }
            for (String factory : List.of("fromString", "valueOf", "parse", "of")) {
                try {
                    Method m = type.getMethod(factory, String.class);
                    if (Modifier.isStatic(m.getModifiers())) {
                        return m.invoke(null, raw);
                    }
                } catch (NoSuchMethodException ignored) {
                    // try the next factory
                } catch (InvocationTargetException e) {
                    throw new IllegalArgumentException(e.getCause());
                }
            }
            try {
                return type.getConstructor(String.class).newInstance(raw);
            } catch (NoSuchMethodException ignored) {
                // fall back to JSON
            }
            return JSON.readValue(raw, JSON.getTypeFactory().constructType(generic));
        } catch (Exception e) {
            throw new BindException("Cannot convert '" + raw + "' to " + type.getSimpleName(), e);
        }
    }

    private static volatile Validator validator;

    /** Bean Validation of parameter constraints, as Quarkus REST applies before invoking. */
    private static void validateParameters(Route route, Object[] args) throws BindException {
        Validator v = validator;
        if (v == null) {
            try {
                v = Validation.buildDefaultValidatorFactory().getValidator();
            } catch (RuntimeException e) {
                return;
            }
            validator = v;
        }
        Set<ConstraintViolation<Object>> violations =
                v.forExecutables().validateParameters(route.target, route.method, args);
        if (!violations.isEmpty()) {
            ConstraintViolation<Object> first = violations.iterator().next();
            throw new BindException(first.getPropertyPath() + ": " + first.getMessage(), null);
        }
    }

    private void handleException(
            Exception e,
            Route route,
            MockHttpServletRequest request,
            MockHttpServletResponse response)
            throws Exception {
        List<Object> handlers = new ArrayList<>();
        handlers.add(route.target);
        handlers.addAll(advice);
        Object bestTarget = null;
        Method best = null;
        int bestDistance = Integer.MAX_VALUE;
        int bestPriority = Integer.MAX_VALUE;
        for (Object h : handlers) {
            for (Method m : allMethods(h.getClass())) {
                ServerExceptionMapper sem = m.getAnnotation(ServerExceptionMapper.class);
                if (sem == null) {
                    continue;
                }
                List<Class<? extends Throwable>> types = new ArrayList<>(List.of(sem.value()));
                if (types.isEmpty()) {
                    for (Class<?> p : m.getParameterTypes()) {
                        if (Throwable.class.isAssignableFrom(p)) {
                            types.add(p.asSubclass(Throwable.class));
                        }
                    }
                }
                for (Class<? extends Throwable> t : types) {
                    int d = distance(e.getClass(), t);
                    if (d < 0) {
                        continue;
                    }
                    if (d < bestDistance || (d == bestDistance && sem.priority() < bestPriority)) {
                        bestDistance = d;
                        bestPriority = sem.priority();
                        best = m;
                        bestTarget = h;
                    }
                }
            }
        }
        if (best == null) {
            if (e instanceof WebApplicationException wae) {
                writeResult(wae.getResponse(), route.produces, response);
                return;
            }
            if (e instanceof ResponseStatusException rse) {
                response.sendError(rse.getStatusCode().value(), rse.getReason());
                return;
            }
            throw new ServletException("Request processing failed: " + e, e);
        }
        Object[] args = new Object[best.getParameterCount()];
        Class<?>[] pts = best.getParameterTypes();
        for (int i = 0; i < pts.length; i++) {
            if (pts[i].isInstance(e)) {
                args[i] = e;
            } else {
                args[i] = context(pts[i], request, response);
            }
        }
        best.setAccessible(true);
        Object result;
        try {
            result = best.invoke(bestTarget, args);
        } catch (InvocationTargetException ite) {
            throw new ServletException(ite.getCause());
        }
        writeResult(result, route.produces, response);
    }

    private static int distance(Class<?> thrown, Class<?> handled) {
        int d = 0;
        for (Class<?> c = thrown; c != null; c = c.getSuperclass()) {
            if (c == handled) {
                return d;
            }
            d++;
        }
        return -1;
    }

    private static void writeResult(
            Object result, List<String> produces, MockHttpServletResponse response)
            throws Exception {
        Object entity = result;
        int status = 200;
        if (result instanceof RestResponse<?> rr) {
            result = rr.toResponse();
            entity = result;
        }
        if (result instanceof Response r) {
            status = r.getStatus();
            r.getStringHeaders().forEach((k, vs) -> vs.forEach(v -> response.addHeader(k, v)));
            entity = r.getEntity();
            if (r.getMediaType() != null && response.getContentType() == null) {
                response.setContentType(r.getMediaType().toString());
            }
        } else if (result instanceof ResponseEntity<?> re) {
            status = re.getStatusCodeValue();
            re.getHeaders().forEach((k, vs) -> vs.forEach(v -> response.addHeader(k, v)));
            entity = re.getBody();
        }
        if (result == null) {
            status = 204;
        }
        response.setStatus(status);
        if (entity == null) {
            return;
        }
        if (entity instanceof String s) {
            if (response.getContentType() == null) {
                response.setContentType(firstProduces(produces, "text/plain"));
            }
            response.getOutputStream().write(s.getBytes(StandardCharsets.UTF_8));
        } else if (entity instanceof byte[] bytes) {
            if (response.getContentType() == null) {
                response.setContentType(firstProduces(produces, "application/octet-stream"));
            }
            response.getOutputStream().write(bytes);
        } else if (entity instanceof Resource res) {
            try (InputStream in = res.getInputStream()) {
                response.getOutputStream().write(in.readAllBytes());
            }
        } else if (entity instanceof InputStream in) {
            response.getOutputStream().write(in.readAllBytes());
        } else if (entity instanceof StreamingResponseBody srb) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            srb.writeTo(out);
            response.getOutputStream().write(out.toByteArray());
        } else {
            if (response.getContentType() == null) {
                response.setContentType("application/json");
            }
            response.getOutputStream().write(JSON.writeValueAsBytes(entity));
        }
    }

    private static String firstProduces(List<String> produces, String fallback) {
        for (String p : produces) {
            String first = p.split(",")[0].trim();
            if (!first.isEmpty() && !first.contains("*")) {
                return first;
            }
        }
        return fallback;
    }
}
