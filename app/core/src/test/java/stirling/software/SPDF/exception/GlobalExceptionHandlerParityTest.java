package stirling.software.SPDF.exception;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.server.core.CurrentRequestManager;
import org.jboss.resteasy.reactive.server.core.Deployment;
import org.jboss.resteasy.reactive.server.core.ResteasyReactiveRequestContext;
import org.jboss.resteasy.reactive.server.core.multipart.FormData;
import org.jboss.resteasy.reactive.server.handlers.ClassRoutingHandler;
import org.jboss.resteasy.reactive.server.handlers.RestInitialHandler;
import org.jboss.resteasy.reactive.server.mapping.RequestMapper;
import org.jboss.resteasy.reactive.server.mapping.RuntimeResource;
import org.jboss.resteasy.reactive.server.mapping.URITemplate;
import org.jboss.resteasy.reactive.server.spi.ServerRestHandler;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.NotAllowedException;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.NotSupportedException;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.core.Response;

import stirling.software.common.configuration.Environment;
import stirling.software.common.i18n.MessageSource;
import stirling.software.common.web.ProblemDetail;
import stirling.software.common.web.RequestContextHolder;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ServletRequestAttributes;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/** Error responses that must match the Spring build: routing misses, conversions, 405/415. */
class GlobalExceptionHandlerParityTest {

    private GlobalExceptionHandler handler;
    private HttpServletRequest request;
    private HttpServletResponse response;

    @BeforeEach
    void setUp() {
        MessageSource messageSource = mock(MessageSource.class);
        lenient()
                .when(messageSource.getMessage(anyString(), any(), anyString(), any()))
                .thenAnswer(inv -> inv.getArgument(2));
        Environment environment = mock(Environment.class);
        lenient().when(environment.getActiveProfiles()).thenReturn(new String[] {});
        handler = new GlobalExceptionHandler(messageSource, environment);
        request = mock(HttpServletRequest.class);
        response = mock(HttpServletResponse.class);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request, response));
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
        CurrentRequestManager.set(null);
    }

    private void request(String method, String uri) {
        when(request.getMethod()).thenReturn(method);
        when(request.getRequestURI()).thenReturn(uri);
    }

    private static ProblemDetail body(Response response) {
        assertThat(response.getEntity()).isInstanceOf(ResponseEntity.class);
        return (ProblemDetail) ((ResponseEntity<?>) response.getEntity()).getBody();
    }

    private static ResteasyReactiveRequestContext matchedContext() {
        ResteasyReactiveRequestContext context = mock(ResteasyReactiveRequestContext.class);
        RuntimeResource target = mock(RuntimeResource.class);
        when(context.getTarget()).thenReturn(target);
        CurrentRequestManager.set(context);
        return context;
    }

    @Test
    void unknownPostUnderApiIs404() {
        request("POST", "/api/v1/general/zzz");

        Response resp = handler.handleRouteNotFoundMapping(new NotFoundException());

        assertThat(resp.getStatus()).isEqualTo(404);
        assertThat(body(resp).getDetail())
                .isEqualTo("No endpoint found for POST /api/v1/general/zzz");
    }

    @Test
    void unknownDeleteUnderApiWithContextPathIs404() {
        request("DELETE", "/pdf/api/zzz");
        when(request.getContextPath()).thenReturn("/pdf");

        Response resp = handler.handleRouteNotFoundMapping(new NotFoundException());

        assertThat(resp.getStatus()).isEqualTo(404);
    }

    @Test
    void unknownPostOffApiStays405() {
        request("POST", "/zzz");

        Response resp = handler.handleRouteNotFoundMapping(new NotFoundException());

        assertThat(resp.getStatus()).isEqualTo(405);
        assertThat(body(resp).getDetail()).endsWith("Supported methods: GET, HEAD");
    }

    @Test
    void queryOrPathConversionFailureOnMatchedRouteIs400() {
        request("GET", "/api/v1/tool-recommendations");
        matchedContext();
        NotFoundException e =
                new NotFoundException(new NumberFormatException("For input string: \"abc\""));

        Response resp = handler.handleRouteNotFoundMapping(e);

        assertThat(resp.getStatus()).isEqualTo(400);
        assertThat(body(resp).getDetail()).isEqualTo("For input string: \"abc\"");
    }

    @Test
    void wrappedNonArgumentConversionFailureUsesDeepestMessage() {
        request("GET", "/api/v1/x");
        matchedContext();
        NotFoundException e =
                new NotFoundException(
                        new RuntimeException(
                                "wrapper",
                                new java.time.format.DateTimeParseException("bad date", "zz", 0)));

        Response resp = handler.handleRouteNotFoundMapping(e);

        assertThat(resp.getStatus()).isEqualTo(400);
        assertThat(body(resp).getDetail()).isEqualTo("bad date");
    }

    @Test
    void matchedNotFoundWithoutCauseKeepsItsResponse() {
        request("GET", "/api/v1/storage/files/1");
        matchedContext();

        Response resp = handler.handleRouteNotFoundMapping(new NotFoundException());

        assertThat(resp.getStatus()).isEqualTo(404);
        assertThat(resp.hasEntity()).isFalse();
    }

    static class SampleForm {
        @RestForm private Integer angle;

        @RestForm("sheets")
        private Integer pagesPerSheet;

        @RestForm private String name;
    }

    @Test
    void formFieldConversionFailureNamesTheField() {
        request("POST", "/api/v1/general/rotate-pdf");
        ResteasyReactiveRequestContext context = matchedContext();
        when(context.getTarget().getParameterTypes()).thenReturn(new Class<?>[] {SampleForm.class});
        FormData form = new FormData(10);
        form.add("angle", "abc");
        form.add("name", "abc");
        when(context.getFormData()).thenReturn(form);
        BadRequestException e =
                new BadRequestException(new NumberFormatException("For input string: \"abc\""));

        Response resp = handler.handleWebApplicationException(e);

        assertThat(resp.getStatus()).isEqualTo(400);
        assertThat(body(resp).getDetail())
                .isEqualTo(
                        "Validation failed: angle: Failed to convert property value of type"
                                + " 'java.lang.String' to required type 'java.lang.Integer' for"
                                + " property 'angle'; For input string: \"abc\"");
    }

    @Test
    void formFieldUsesAnnotationName() {
        request("POST", "/api/v1/general/multi-page-layout");
        ResteasyReactiveRequestContext context = matchedContext();
        when(context.getTarget().getParameterTypes()).thenReturn(new Class<?>[] {SampleForm.class});
        FormData form = new FormData(10);
        form.add("sheets", "4.0");
        when(context.getFormData()).thenReturn(form);

        Response resp =
                handler.handleWebApplicationException(
                        new BadRequestException(
                                new NumberFormatException("For input string: \"4.0\"")));

        assertThat(body(resp).getDetail())
                .startsWith("Validation failed: sheets: Failed to convert");
    }

    @Test
    void formFailureWithoutKnownFieldFallsBackToArgumentDetail() {
        request("POST", "/api/v1/x");
        matchedContext();

        Response resp =
                handler.handleWebApplicationException(
                        new BadRequestException(
                                new NumberFormatException("For input string: \"q\"")));

        assertThat(resp.getStatus()).isEqualTo(400);
        assertThat(body(resp).getDetail()).isEqualTo("For input string: \"q\"");
    }

    @Test
    void malformedJsonBodyBecomesInvalidRequestBody() {
        request("POST", "/api/v1/x");
        JacksonException jackson = null;
        try {
            new ObjectMapper().readValue("{bad", Map.class);
        } catch (JacksonException ex) {
            jackson = ex;
        }
        assertThat(jackson).isNotNull();

        Response resp =
                handler.handleWebApplicationException(
                        new WebApplicationException(jackson, Response.Status.BAD_REQUEST));

        assertThat(resp.getStatus()).isEqualTo(400);
        assertThat(body(resp).getDetail()).startsWith("Invalid request body: ");
    }

    @Test
    void otherStatusesKeepTheirResponse() {
        request("POST", "/api/v1/x");

        Response resp =
                handler.handleWebApplicationException(
                        new WebApplicationException(new IllegalArgumentException("x"), 409));

        assertThat(resp.getStatus()).isEqualTo(409);
        assertThat(resp.hasEntity()).isFalse();
    }

    private static RuntimeResource resource(String... consumes) {
        RuntimeResource resource = mock(RuntimeResource.class);
        List<jakarta.ws.rs.core.MediaType> types = new ArrayList<>();
        for (String type : consumes) {
            types.add(jakarta.ws.rs.core.MediaType.valueOf(type));
        }
        lenient().when(resource.getConsumes()).thenReturn(types);
        return resource;
    }

    private static RequestMapper<RuntimeResource> mapper(String path, RuntimeResource resource) {
        ArrayList<RequestMapper.RequestPath<RuntimeResource>> paths = new ArrayList<>();
        paths.add(new RequestMapper.RequestPath<>(false, new URITemplate(path, false), resource));
        return new RequestMapper<>(paths);
    }

    // Real RESTEasy routing objects for /api/v1/files: GET+DELETE /{id}, POST /upload
    private static ResteasyReactiveRequestContext routedContext(String method, String path) {
        Map<String, RequestMapper<RuntimeResource>> mappers = new LinkedHashMap<>();
        mappers.put("GET", mapper("/{id}", resource()));
        mappers.put("DELETE", mapper("/{id}", resource()));
        mappers.put("POST", mapper("/upload", resource("multipart/form-data")));
        ClassRoutingHandler routing = new ClassRoutingHandler(mappers, 0, false);
        ArrayList<RequestMapper.RequestPath<RestInitialHandler.InitialMatch>> classes =
                new ArrayList<>();
        classes.add(
                new RequestMapper.RequestPath<>(
                        true,
                        new URITemplate("/api/v1/files", true),
                        new RestInitialHandler.InitialMatch(
                                new ServerRestHandler[] {routing}, new byte[1], 1)));
        Deployment deployment = mock(Deployment.class);
        when(deployment.getClassMappers()).thenReturn(classes);
        ResteasyReactiveRequestContext context = mock(ResteasyReactiveRequestContext.class);
        when(context.getDeployment()).thenReturn(deployment);
        when(context.getPathWithoutPrefix()).thenReturn(path);
        lenient().when(context.getMethod()).thenReturn(method);
        CurrentRequestManager.set(context);
        return context;
    }

    @Test
    void allowedMethodsComeFromTheMatchingRoutes() {
        ResteasyReactiveRequestContext context = routedContext("POST", "/api/v1/files/42");

        assertThat(GlobalExceptionHandler.allowedMethods(context)).containsExactly("DELETE", "GET");
    }

    @Test
    void methodNotAllowedDetailListsSupportedMethods() {
        request("POST", "/api/v1/files/42");
        routedContext("POST", "/api/v1/files/42");
        NotAllowedException e = new NotAllowedException(Response.status(405).build());

        Response resp = handler.handleMethodNotSupportedMapping(e);

        assertThat(resp.getStatus()).isEqualTo(405);
        assertThat(body(resp).getDetail())
                .isEqualTo(
                        "HTTP method 'POST' is not supported for this endpoint. Supported"
                                + " methods: DELETE, GET");
    }

    @Test
    void unsupportedMediaTypeListsConsumes() {
        request("POST", "/api/v1/files/upload");
        when(request.getContentType()).thenReturn("text/plain");
        routedContext("POST", "/api/v1/files/upload");

        Response resp = handler.handleMediaTypeNotSupportedMapping(new NotSupportedException());

        assertThat(resp.getStatus()).isEqualTo(415);
        assertThat(body(resp).getDetail())
                .isEqualTo(
                        "Media type 'text/plain' is not supported. Supported media types:"
                                + " [multipart/form-data]");
    }

    @Test
    void unsupportedMediaTypeUsesTargetConsumesWhenSet() {
        ResteasyReactiveRequestContext context = mock(ResteasyReactiveRequestContext.class);
        RuntimeResource target = resource("application/json");
        when(context.getTarget()).thenReturn(target);

        assertThat(GlobalExceptionHandler.supportedMediaTypes(context))
                .extracting(Object::toString)
                .containsExactly("application/json");
    }

    @Test
    void unsupportedMediaTypeOmitsUnknownSupportedTypes() {
        request("POST", "/api/v1/x");
        when(request.getContentType()).thenReturn("text/plain");

        Response resp = handler.handleMediaTypeNotSupportedMapping(new NotSupportedException());

        assertThat(resp.getStatus()).isEqualTo(415);
        assertThat(body(resp).getDetail()).isEqualTo("Media type 'text/plain' is not supported.");
        assertThat(body(resp).getProperties()).doesNotContainKey("supportedMediaTypes");
    }

    @Test
    void undertowAbortMessagesAreClientDisconnects() {
        for (String message :
                List.of(
                        "UT000127: Response has already been sent",
                        "UT000034: Stream is closed",
                        "UT000002: The response has already been started")) {
            assertThat(GlobalExceptionHandler.isClientDisconnectException(new IOException(message)))
                    .as(message)
                    .isTrue();
            assertThat(
                            GlobalExceptionHandler.isClientDisconnectException(
                                    new IOException("wrapped", new IOException(message))))
                    .isTrue();
        }
        assertThat(GlobalExceptionHandler.isClientDisconnectException(new IOException("disk full")))
                .isFalse();
    }

    @Test
    void undertowAbortReturnsNoBody() {
        request("GET", "/api/v1/x");

        Response resp =
                handler.handleIOExceptionMapping(
                        new IOException("UT000127: Response has already been sent"));

        assertThat(resp.getStatus()).isEqualTo(500);
        assertThat(((ResponseEntity<?>) resp.getEntity()).getBody()).isNull();
    }

    @Test
    void committedResponseGetsNoErrorBody() {
        request("GET", "/api/v1/x");
        when(response.isCommitted()).thenReturn(true);

        Response resp = handler.handleIOExceptionMapping(new IOException("disk full"));

        assertThat(resp.getStatus()).isEqualTo(500);
        assertThat(resp.hasEntity()).isFalse();
    }
}
