package stirling.software.saas.accountlink;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.lang.reflect.Method;
import java.lang.reflect.ParameterizedType;
import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.StreamingResponseBody;
import stirling.software.common.web.StreamingResponseBodyWriter;
import stirling.software.saas.accountlink.InstanceAiGatewayService.EngineReply;
import stirling.software.saas.test.MockHttpServletRequest;

/**
 * The gateway through the resource methods, checking that every proxy method declares a {@link
 * StreamingResponseBody} the streaming writer accepts and that the streamed reply arrives intact.
 */
class InstanceAiControllerDispatchTest {

    private InstanceAiGatewayService gateway;
    private InstanceAiUsageService usageService;
    private InstanceAiController controller;

    @BeforeEach
    void setUp() {
        gateway = mock(InstanceAiGatewayService.class);
        usageService = mock(InstanceAiUsageService.class);
        controller = new InstanceAiController(gateway, usageService, true);
        SecurityContextHolder.getContext().setAuthentication(instance());
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    private static LinkedInstanceAuthenticationToken instance() {
        return new LinkedInstanceAuthenticationToken(42L, 99L);
    }

    private static EngineReply reply(int status, String contentType, String body) {
        return new EngineReply(
                status,
                contentType,
                new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }

    private static HttpServletRequest request(String method, String uri) {
        MockHttpServletRequest request = new MockHttpServletRequest(method, uri);
        int q = uri.indexOf('?');
        if (q >= 0) {
            request.setRequestURI(uri.substring(0, q));
            request.setQueryString(uri.substring(q + 1));
        }
        return request;
    }

    private static String body(ResponseEntity<StreamingResponseBody> response) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        new StreamingResponseBodyWriter()
                .writeTo(response.getBody(), StreamingResponseBody.class, null, null, null, null, out);
        return out.toString(StandardCharsets.UTF_8);
    }

    private static String contentType(ResponseEntity<?> response) {
        return response.getHeaders().getFirst(HttpHeaders.CONTENT_TYPE);
    }

    @Test
    void everyProxyMethodDeclaresAStreamingBodyTheWriterAccepts() {
        for (Method m : InstanceAiController.class.getDeclaredMethods()) {
            if (!java.util.Set.of("get", "post", "delete").contains(m.getName())) continue;
            ParameterizedType type = (ParameterizedType) m.getGenericReturnType();
            assertThat(type.getRawType()).isEqualTo(ResponseEntity.class);
            assertThat(type.getActualTypeArguments()[0]).isEqualTo(StreamingResponseBody.class);
            assertThat(
                            new StreamingResponseBodyWriter()
                                    .isWriteable(StreamingResponseBody.class, null, null, null))
                    .isTrue();
        }
    }

    @Test
    void theOrchestratorStreamReachesTheInstanceAsNdjson() throws Exception {
        String frames = "{\"event\":\"progress\"}\n{\"event\":\"result\"}\n";
        when(gateway.forward(
                        eq("POST"),
                        eq("/api/v1/orchestrator"),
                        isNull(),
                        anyString(),
                        eq(42L),
                        eq("alice")))
                .thenReturn(reply(200, "application/x-ndjson", frames));

        ResponseEntity<StreamingResponseBody> response =
                controller.post(
                        request("POST", "/api/v1/instance/ai/api/v1/orchestrator"), "alice", "{}");

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(contentType(response)).isEqualTo("application/x-ndjson");
        assertThat(body(response)).isEqualTo(frames);

        verify(usageService).recordCall(99L, 42L, "/api/v1/orchestrator");
    }

    @Test
    void aJsonReplyIsPassedThroughAsJson() throws Exception {
        when(gateway.forward(eq("GET"), eq("/health"), isNull(), isNull(), eq(42L), eq("alice")))
                .thenReturn(reply(200, "application/json", "{\"status\":\"ok\"}"));

        ResponseEntity<StreamingResponseBody> response =
                controller.get(request("GET", "/api/v1/instance/ai/health"), "alice");

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(contentType(response)).isEqualTo("application/json");
        assertThat(body(response)).isEqualTo("{\"status\":\"ok\"}");
    }

    @Test
    void anEngineErrorKeepsItsStatusAndIsNotBilled() throws Exception {
        when(gateway.forward(
                        eq("POST"), eq("/api/v1/pdf/edit"), isNull(), anyString(), eq(42L), any()))
                .thenReturn(reply(422, "application/json", "{\"detail\":\"bad plan\"}"));

        ResponseEntity<StreamingResponseBody> response =
                controller.post(request("POST", "/api/v1/instance/ai/api/v1/pdf/edit"), null, "{}");

        assertThat(response.getStatusCode().value()).isEqualTo(422);
        assertThat(body(response)).isEqualTo("{\"detail\":\"bad plan\"}");

        verify(usageService, never()).recordCall(any(), any(), any());
    }

    @Test
    void queryParametersReachTheGatewayWithThePath() throws Exception {
        // The math auditor sends its tolerance as a query parameter; dropping it ran defaults.
        when(gateway.forward(
                        eq("POST"),
                        eq("/api/v1/ai/math-auditor-agent/deliberate"),
                        eq("tolerance=0.01"),
                        anyString(),
                        eq(42L),
                        any()))
                .thenReturn(reply(200, "application/json", "{\"verdict\":\"ok\"}"));

        ResponseEntity<StreamingResponseBody> response =
                controller.post(
                        request(
                                "POST",
                                "/api/v1/instance/ai/api/v1/ai/math-auditor-agent/deliberate?tolerance=0.01"),
                        null,
                        "{}");

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(body(response)).isEqualTo("{\"verdict\":\"ok\"}");

        verify(usageService).recordCall(99L, 42L, "/api/v1/ai/math-auditor-agent/deliberate");
    }

    @Test
    void sharingOffAnswersPlainlyWithoutDiallingTheEngine() throws Exception {
        InstanceAiController off = new InstanceAiController(gateway, usageService, false);

        ResponseEntity<StreamingResponseBody> response =
                off.get(request("GET", "/api/v1/instance/ai/health"), null);

        assertThat(response.getStatusCode().value()).isEqualTo(503);
        assertThat(body(response)).contains("sharing is not enabled");
        verify(gateway, never()).forward(any(), any(), any(), any(), any(), any());
    }
}
