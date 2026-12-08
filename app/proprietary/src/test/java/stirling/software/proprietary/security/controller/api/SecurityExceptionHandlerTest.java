package stirling.software.proprietary.security.controller.api;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.lang.reflect.Method;
import java.net.URI;
import java.util.List;
import java.util.Map;

import org.jboss.resteasy.reactive.server.ServerExceptionMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import io.quarkus.security.ForbiddenException;
import io.quarkus.security.UnauthorizedException;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.ws.rs.Priorities;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;

import stirling.software.common.security.AccessDeniedException;
import stirling.software.common.security.AuthorizationDeniedException;
import stirling.software.common.web.ProblemDetail;
import stirling.software.common.web.RequestContextHolder;
import stirling.software.common.web.ServletRequestAttributes;

class SecurityExceptionHandlerTest {

    private final SecurityExceptionHandler handler = new SecurityExceptionHandler();

    @AfterEach
    void clearRequest() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void forbiddenFromMethodSecurityAnswersWithBaseProblemDetail() throws Exception {
        bindRequest("/api/v1/admin/settings");

        Response response = handler.forbiddenMapping(new ForbiddenException("Access Denied"), null);

        assertBaseProblem(response, "/api/v1/admin/settings");
    }

    @Test
    void anonymousMethodDenialIsAlso403ProblemDetailLikeSpring() throws Exception {
        bindRequest("/api/v1/audit/data");

        Response response = handler.unauthorizedMapping(new UnauthorizedException(), null);

        assertBaseProblem(response, "/api/v1/audit/data");
    }

    @Test
    void accessDeniedExceptionKeepsProblemDetailAndGainsInstance() throws Exception {
        bindRequest("/api/v1/proprietary/ui-data/admin-settings");

        Response response =
                handler.accessDeniedMapping(
                        new AuthorizationDeniedException("Private connection details"), null);

        assertBaseProblem(response, "/api/v1/proprietary/ui-data/admin-settings");
    }

    @Test
    void instanceFallsBackToUriInfoPathWithoutQuery() throws Exception {
        UriInfo uriInfo = mock(UriInfo.class);
        when(uriInfo.getRequestUri())
                .thenReturn(URI.create("http://localhost:8080/ctx/api/v1/admin/x?secret=1"));

        Response response = handler.forbiddenMapping(new ForbiddenException(), uriInfo);

        assertBaseProblem(response, "/ctx/api/v1/admin/x");
    }

    @Test
    void missingRequestOmitsInstance() {
        Response response = handler.forbiddenMapping(new ForbiddenException(), null);

        ProblemDetail detail = assertInstanceOf(ProblemDetail.class, response.getEntity());
        assertNull(detail.getInstance());
        assertEquals(403, response.getStatus());
    }

    @Test
    void mappersOutrankCommonFilterChainMappers() throws Exception {
        assertMapper("accessDeniedMapping", AccessDeniedException.class);
        assertMapper("forbiddenMapping", ForbiddenException.class);
        assertMapper("unauthorizedMapping", UnauthorizedException.class);
    }

    private static void assertMapper(String name, Class<? extends Throwable> type)
            throws Exception {
        Method method = SecurityExceptionHandler.class.getMethod(name, type, UriInfo.class);
        ServerExceptionMapper mapper = method.getAnnotation(ServerExceptionMapper.class);
        assertNotNull(mapper, name);
        assertArrayEquals(new Class<?>[] {type}, mapper.value());
        assertTrue(mapper.priority() < Priorities.USER, name);
    }

    private static void bindRequest(String uri) {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getRequestURI()).thenReturn(uri);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    private static void assertBaseProblem(Response response, String instance) throws Exception {
        assertEquals(403, response.getStatus());
        assertEquals("application/problem+json", String.valueOf(response.getMediaType()));
        ProblemDetail detail = assertInstanceOf(ProblemDetail.class, response.getEntity());
        Map<String, Object> json =
                new ObjectMapper()
                        .readValue(
                                new ObjectMapper().writeValueAsString(detail),
                                new TypeReference<Map<String, Object>>() {});
        assertEquals(List.of("detail", "instance", "status", "title"), List.copyOf(json.keySet()));
        assertEquals("Forbidden", json.get("title"));
        assertEquals(403, json.get("status"));
        assertEquals("Access denied", json.get("detail"));
        assertEquals(instance, json.get("instance"));
    }
}
