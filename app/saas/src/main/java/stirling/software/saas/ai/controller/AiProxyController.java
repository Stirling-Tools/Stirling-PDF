package stirling.software.saas.ai.controller;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.Context;
import org.jboss.resteasy.reactive.RestPath;
import stirling.software.common.annotations.api.HiddenApi;
import java.io.InputStream;
import java.net.http.HttpResponse;
import java.util.Optional;

import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.StreamingResponseBody;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.servlet.http.HttpServletRequest;

import lombok.extern.slf4j.Slf4j;

import stirling.software.saas.ai.service.AiProxyService;
import stirling.software.saas.payg.cap.RequiresFeature;
import stirling.software.saas.payg.model.FeatureGate;


@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/ai")
@RequiresFeature(FeatureGate.AI_SUPPORT)
@Tag(name = "AI")
@HiddenApi
@Slf4j
public class AiProxyController {

    private final AiProxyService aiProxyService;

    public AiProxyController(AiProxyService aiProxyService) {
        this.aiProxyService = aiProxyService;
    }

    @POST
    @Path("/generate_section")
    public ResponseEntity<StreamingResponseBody> generateSection(@Context HttpServletRequest request) {
        return proxy("POST", "/api/generate_section", request, false);
    }

    @POST
    @Path("/generate_all_sections")
    public ResponseEntity<StreamingResponseBody> generateAllSections(@Context HttpServletRequest request) {
        return proxy("POST", "/api/generate_all_sections", request, false);
    }

    @POST
    @Path("/intent/check")
    public ResponseEntity<StreamingResponseBody> intentCheck(@Context HttpServletRequest request) {
        return proxy("POST", "/api/intent/check", request, false);
    }

    @POST
    @Path("/chat/route")
    public ResponseEntity<StreamingResponseBody> chatRoute(@Context HttpServletRequest request) {
        return proxy("POST", "/api/chat/route", request, false);
    }

    @POST
    @Path("/chat/create-smart-folder")
    public ResponseEntity<StreamingResponseBody> createSmartFolder(@Context HttpServletRequest request) {
        return proxy("POST", "/api/chat/create-smart-folder", request, false);
    }

    @POST
    @Path("/chat/info")
    public ResponseEntity<StreamingResponseBody> chatInfo(@Context HttpServletRequest request) {
        return proxy("POST", "/api/chat/info", request, false);
    }

    @POST
    @Path("/pdf/answer")
    public ResponseEntity<StreamingResponseBody> pdfAnswer(@Context HttpServletRequest request) {
        return proxy("POST", "/api/pdf/answer", request, false);
    }

    @POST
    @Path("/progressive_render")
    public ResponseEntity<StreamingResponseBody> progressiveRender(@Context HttpServletRequest request) {
        return proxy("POST", "/api/progressive_render", request, false);
    }

    @GET
    @Path("/versions/{userId}")
    public ResponseEntity<StreamingResponseBody> versions(@RestPath String userId,
            @Context HttpServletRequest request) {
        return proxy("GET", "/api/versions/" + userId, request, false);
    }

    @GET
    @Path("/style/{userId}")
    public ResponseEntity<StreamingResponseBody> style(@RestPath String userId,
            @Context HttpServletRequest request) {
        return proxy("GET", "/api/style/" + userId, request, false);
    }

    @POST
    @Path("/style/{userId}")
    public ResponseEntity<StreamingResponseBody> updateStyle(@RestPath String userId,
            @Context HttpServletRequest request) {
        return proxy("POST", "/api/style/" + userId, request, false);
    }

    @POST
    @Path("/import_template")
    public ResponseEntity<StreamingResponseBody> importTemplate(@Context HttpServletRequest request) {
        return proxy("POST", "/api/import_template", request, false);
    }

    @POST
    @Path("/edit/sessions")
    public ResponseEntity<StreamingResponseBody> createEditSession(@Context HttpServletRequest request) {
        return proxy("POST", "/api/edit/sessions", request, false);
    }

    @POST
    @Path("/edit/sessions/{sessionId}/messages")
    public ResponseEntity<StreamingResponseBody> editSessionMessage(@RestPath String sessionId,
            @Context HttpServletRequest request) {
        return proxy("POST", "/api/edit/sessions/" + sessionId + "/messages", request, false);
    }

    @POST
    @Path("/edit/sessions/{sessionId}/attachments")
    public ResponseEntity<StreamingResponseBody> editSessionAttachment(@RestPath String sessionId,
            @Context HttpServletRequest request) {
        return proxy("POST", "/api/edit/sessions/" + sessionId + "/attachments", request, false);
    }

    @POST
    @Path("/edit/sessions/{sessionId}/run")
    @Produces(MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseEntity<StreamingResponseBody> runEditSession(@RestPath String sessionId,
            @Context HttpServletRequest request) {
        return proxy("POST", "/api/edit/sessions/" + sessionId + "/run", request, true);
    }

    @GET
    @Path("/pdf-editor/document")
    public ResponseEntity<StreamingResponseBody> pdfEditorDocument(@Context HttpServletRequest request) {
        return proxy("GET", "/api/pdf-editor/document", request, false);
    }

    @POST
    @Path("/pdf-editor/upload")
    public ResponseEntity<StreamingResponseBody> pdfEditorUpload(@Context HttpServletRequest request) {
        return proxy("POST", "/api/pdf-editor/upload", request, false);
    }

    @GET
    @Path("/output/{path: .*}")
    public ResponseEntity<StreamingResponseBody> output(@Context HttpServletRequest request) {
        String requestUri = request.getRequestURI();
        String prefix = request.getContextPath() + "/api/v1/ai/output/";
        String path = requestUri.startsWith(prefix) ? requestUri.substring(prefix.length()) : "";
        return proxy("GET", "/output/" + path, request, false);
    }

    // Health endpoint at /api/v1/ai/health is owned by the proprietary AiEngineController; both
    // proxy to the same backing AI engine. No need for credit-aware wrapping on a health probe.

    /**
     * Proxy method.
     *
     * @param method HTTP method
     * @param path API path
     * @param request The incoming request
     * @param acceptEventStream Whether to accept event stream responses
     */
    private ResponseEntity<StreamingResponseBody> proxy(
            String method, String path, HttpServletRequest request, boolean acceptEventStream) {
        try {
            // Forward to AI backend
            HttpResponse<InputStream> aiResponse =
                    aiProxyService.forward(method, path, request, acceptEventStream);

            // Build response headers
            HttpHeaders headers = new HttpHeaders();
            copyHeader(aiResponse, headers, HttpHeaders.CONTENT_TYPE);
            copyHeader(aiResponse, headers, HttpHeaders.CACHE_CONTROL);
            copyHeader(aiResponse, headers, "X-Accel-Buffering");
            copyHeader(aiResponse, headers, HttpHeaders.CONTENT_DISPOSITION);
            copyHeader(aiResponse, headers, HttpHeaders.CONTENT_LENGTH);
            if (acceptEventStream && !headers.containsHeader(HttpHeaders.CONTENT_TYPE)) {
                headers.set(HttpHeaders.CONTENT_TYPE, MediaType.TEXT_EVENT_STREAM_VALUE);
            }

            StreamingResponseBody body =
                    outputStream -> {
                        try (InputStream inputStream = aiResponse.body()) {
                            inputStream.transferTo(outputStream);
                        }
                    };
            HttpStatus status =
                    Optional.ofNullable(HttpStatus.resolve(aiResponse.statusCode()))
                            .orElse(HttpStatus.BAD_GATEWAY);
            return new ResponseEntity<>(body, headers, status);
        } catch (Exception exc) {
            log.error("AI proxy failed path={}", path, exc);
            StreamingResponseBody body =
                    outputStream ->
                            outputStream.write("{\"error\":\"AI backend unavailable\"}".getBytes());
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            return new ResponseEntity<>(body, headers, HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    private void copyHeader(HttpResponse<?> response, HttpHeaders headers, String headerName) {
        if (headerName == null || headerName.isBlank()) {
            return;
        }
        response.headers()
                .firstValue(headerName)
                .filter(value -> value != null && !value.isBlank())
                .filter(value -> !value.contains("\r") && !value.contains("\n"))
                .ifPresent(
                        value -> {
                            try {
                                headers.set(headerName, value);
                            } catch (IllegalArgumentException exc) {
                                log.warn("Skipping invalid header {}: {}", headerName, value);
                            }
                        });
    }
}
