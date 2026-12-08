package stirling.software.common.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.lang.annotation.Annotation;
import java.lang.reflect.Method;
import java.math.BigInteger;
import java.net.URI;
import java.util.List;

import org.jboss.resteasy.reactive.RestQuery;
import org.junit.jupiter.api.Test;

import jakarta.ws.rs.Path;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ResourceInfo;
import jakarta.ws.rs.core.MultivaluedHashMap;
import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.core.UriInfo;
import jakarta.ws.rs.ext.ReaderInterceptorContext;

import stirling.software.common.web.error.HttpMessageNotReadableException;
import stirling.software.common.web.error.NoResourceFoundException;

class SpringParityFiltersTest {

    @Test
    void springNumberRules() {
        assertEquals("16", SpringScalars.canonical(int.class, " 1 6 "));
        assertEquals("-16", SpringScalars.canonical(Long.class, "-0x10"));
        assertEquals("255", SpringScalars.canonical(BigInteger.class, "#ff"));
        assertEquals("2.5", SpringScalars.canonical(Double.class, " 2.5 "));
        NumberFormatException e =
                assertThrows(
                        NumberFormatException.class, () -> SpringScalars.canonical(int.class, ""));
        assertEquals("For input string: \"\"", e.getMessage());
        assertFalse(SpringScalars.supports(String.class));
        assertTrue(SpringScalars.supports(boolean.class));
    }

    @Test
    void springBooleanRules() {
        for (String yes : List.of("true", " ON ", "Yes", "1")) {
            assertTrue(SpringScalars.parseBoolean(yes), yes);
        }
        for (String no : List.of("false", "off", "NO", "0")) {
            assertFalse(SpringScalars.parseBoolean(no), no);
        }
        IllegalArgumentException e =
                assertThrows(
                        IllegalArgumentException.class, () -> SpringScalars.parseBoolean("zzz"));
        assertEquals("Invalid boolean value [zzz]", e.getMessage());
    }

    @Path("/api/v1/general")
    static class Routes {
        @Path("/rotate-pdf")
        public void plain() {}

        @Path("/")
        public void slash() {}

        @Path("/output/{path: .*}")
        public void catchAll() {}

        @Path("/{action:invite|transfer}")
        public void alternatives() {}

        public void noPath() {}
    }

    static class Unrouted {
        public void none() {}
    }

    private static Method route(Class<?> type, String name) throws Exception {
        return type.getMethod(name);
    }

    @Test
    void trailingSlashRejectedOnlyForPlainTemplates() throws Exception {
        assertTrue(
                TrailingSlashFilter.rejectsTrailingSlash(
                        route(Routes.class, "plain"), Routes.class));
        // Any regex variable last is left alone, even one that cannot match a slash
        assertFalse(
                TrailingSlashFilter.rejectsTrailingSlash(
                        route(Routes.class, "alternatives"), Routes.class));
        assertTrue(
                TrailingSlashFilter.rejectsTrailingSlash(
                        route(Routes.class, "noPath"), Routes.class));
        assertFalse(
                TrailingSlashFilter.rejectsTrailingSlash(
                        route(Routes.class, "slash"), Routes.class));
        assertFalse(
                TrailingSlashFilter.rejectsTrailingSlash(
                        route(Routes.class, "catchAll"), Routes.class));
        assertFalse(
                TrailingSlashFilter.rejectsTrailingSlash(
                        route(Unrouted.class, "none"), Unrouted.class));
    }

    private static ContainerRequestContext request(String path, String query) {
        ContainerRequestContext request = mock(ContainerRequestContext.class);
        UriInfo uriInfo = mock(UriInfo.class);
        when(request.getUriInfo()).thenReturn(uriInfo);
        when(request.getMethod()).thenReturn("POST");
        when(uriInfo.getPath()).thenReturn(path);
        when(uriInfo.getRequestUri()).thenReturn(URI.create("http://h" + path));
        MultivaluedMap<String, String> params = new MultivaluedHashMap<>();
        if (query != null) {
            String[] pair = query.split("=", 2);
            params.add(pair[0], pair[1]);
        }
        when(uriInfo.getQueryParameters()).thenReturn(params);
        return request;
    }

    private static ResourceInfo resource(Class<?> type, Method method) {
        ResourceInfo info = mock(ResourceInfo.class);
        when(info.getResourceMethod()).thenReturn(method);
        when(info.getResourceClass()).thenAnswer(i -> type);
        return info;
    }

    @Test
    void trailingSlashFilterThrowsNoResourceFound() throws Exception {
        TrailingSlashFilter filter = new TrailingSlashFilter();
        ResourceInfo plain = resource(Routes.class, route(Routes.class, "plain"));
        assertThrows(
                NoResourceFoundException.class,
                () ->
                        filter.rejectTrailingSlash(
                                request("/api/v1/general/rotate-pdf/", null), plain));
        filter.rejectTrailingSlash(request("/api/v1/general/rotate-pdf", null), plain);
        filter.rejectTrailingSlash(request("/", null), plain);
    }

    static class QueryRoutes {
        public void download(
                @RestQuery boolean inline,
                @QueryParam("raw") Boolean raw,
                @RestQuery String name,
                Boolean body) {}
    }

    @Test
    void queryBooleansAreValidatedTheSpringWay() throws Exception {
        Method download =
                QueryRoutes.class.getMethod(
                        "download", boolean.class, Boolean.class, String.class, Boolean.class);
        assertEquals(List.of("inline", "raw"), QueryBooleanFilter.booleanParams(download));

        QueryBooleanFilter filter = new QueryBooleanFilter();
        ResourceInfo info = resource(QueryRoutes.class, download);
        filter.validateBooleans(request("/d", "inline=on"), info);
        filter.validateBooleans(request("/d", "raw="), info);
        filter.validateBooleans(request("/d", "name=zzz"), info);
        IllegalArgumentException e =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> filter.validateBooleans(request("/d", "raw=zzz"), info));
        assertEquals("Invalid boolean value [zzz]", e.getMessage());
    }

    @Test
    void blankContentTypeIsDroppedBeforeRouting() {
        MissingContentTypeFilter filter = new MissingContentTypeFilter();
        ContainerRequestContext blank = mock(ContainerRequestContext.class);
        MultivaluedMap<String, String> headers = new MultivaluedHashMap<>();
        headers.add("Content-Type", "");
        when(blank.getHeaders()).thenReturn(headers);
        filter.dropBlankContentType(blank);
        assertNull(headers.get("Content-Type"));

        ContainerRequestContext set = mock(ContainerRequestContext.class);
        MultivaluedMap<String, String> kept = new MultivaluedHashMap<>();
        kept.add("Content-Type", "application/json");
        when(set.getHeaders()).thenReturn(kept);
        filter.dropBlankContentType(set);
        assertEquals(List.of("application/json"), kept.get("Content-Type"));
    }

    static class Bodies {
        public void required(Object body) {}

        @OptionalBody
        public void optional(Object body) {}
    }

    @Test
    void emptyBodyIsRejectedUnlessOptional() throws Exception {
        Method required = Bodies.class.getMethod("required", Object.class);
        Method optional = Bodies.class.getMethod("optional", Object.class);
        ReaderInterceptorContext empty = mock(ReaderInterceptorContext.class);
        when(empty.proceed()).thenReturn(null);
        when(empty.getAnnotations()).thenReturn(new Annotation[0]);

        HttpMessageNotReadableException e =
                assertThrows(
                        HttpMessageNotReadableException.class,
                        () -> new RequiredBodyInterceptor(() -> required).aroundReadFrom(empty));
        assertNull(e.getCause());
        assertNull(new RequiredBodyInterceptor(() -> optional).aroundReadFrom(empty));
        // No request target: JAX-RS's null is kept
        assertNull(new RequiredBodyInterceptor(() -> null).aroundReadFrom(empty));

        Object body = new Object();
        ReaderInterceptorContext full = mock(ReaderInterceptorContext.class);
        when(full.proceed()).thenReturn(body);
        assertSame(body, new RequiredBodyInterceptor(() -> required).aroundReadFrom(full));
    }
}
