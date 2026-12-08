package stirling.software.saas.ai.controller;

import stirling.software.proprietary.data.ReadOnlyTransactional;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.Context;
import org.jboss.resteasy.reactive.RestPath;
import org.jboss.resteasy.reactive.RestQuery;
import stirling.software.common.annotations.api.HiddenApi;
import java.io.InputStream;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.SecurityContextHolder;
import jakarta.transaction.Transactional;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.common.web.StreamingResponseBody;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.servlet.http.HttpServletRequest;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.ApiKeyAuthenticationToken;
import stirling.software.proprietary.security.model.User;
import stirling.software.saas.ai.model.AiCreateSession;
import stirling.software.saas.ai.repository.AiCreateSessionRepository;
import stirling.software.saas.ai.service.AiCreateProxyService;
import stirling.software.saas.ai.service.AiCreateSessionService;
import stirling.software.saas.payg.cap.RequiresFeature;
import stirling.software.saas.payg.charge.ChargeContext;
import stirling.software.saas.payg.charge.JobChargeService;
import stirling.software.saas.payg.model.BillingCategory;
import stirling.software.saas.payg.model.FeatureGate;
import stirling.software.saas.payg.model.JobSource;
import stirling.software.saas.payg.model.ProcessType;
import stirling.software.saas.util.AuthenticationUtils;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;


@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/ai/create")
@Tag(name = "AI")
@HiddenApi
@RequiredArgsConstructor
@RequiresFeature(FeatureGate.AI_SUPPORT)
@Slf4j
public class AiCreateController {

    private final AiCreateSessionService sessionService;
    private final AiCreateProxyService proxyService;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final UserRepository userRepository;
    private final JobChargeService jobChargeService;

    @POST
    @Path("/sessions")
    public ResponseEntity<CreateSessionResponse> createSession(CreateSessionRequest request) {
        if (request.prompt() == null || request.prompt().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Prompt is required");
        }
        AiCreateSession session =
                sessionService.createSession(
                        request.prompt(),
                        request.docType(),
                        request.templateId(),
                        request.templateTex(),
                        request.previewTex());
        log.info(
                "AI create session created sessionId={} userId={} docType={} templateId={}",
                session.getSessionId(),
                session.getUserId(),
                session.getDocType(),
                session.getTemplateId());
        chargeForCreate(session);
        return ResponseEntity.ok(new CreateSessionResponse(session.getSessionId()));
    }

    /**
     * Bill one document for a new AI Create session — creating a document is the charge point;
     * follow-up edits on the same session (outline / reprompt / draft / template / stream) carry no
     * charge. AI usage is billable, so a JWT (web) session counts the same as an API-key one.
     *
     * <p>Best-effort: a charge failure must not block the user's session. Entitlement is already
     * enforced upstream — this controller is {@code @RequiresFeature(AI_SUPPORT)}, so the
     * EntitlementGuard 402s a team with no AI allowance before we ever get here; this call only
     * does the accounting (free-grant draw + Stripe meter).
     */
    private void chargeForCreate(AiCreateSession session) {
        try {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            User user = AuthenticationUtils.getCurrentUser(auth, userRepository);
            if (user == null || user.getTeam() == null) {
                return;
            }
            JobSource source =
                    auth instanceof ApiKeyAuthenticationToken ? JobSource.API : JobSource.WEB;
            ChargeContext ctx =
                    new ChargeContext(
                            user.getId(),
                            user.getTeam().getId(),
                            source,
                            ProcessType.SINGLE_TOOL,
                            BillingCategory.AI,
                            null);
            jobChargeService.chargeStandalone(ctx, 1);
        } catch (RuntimeException e) {
            log.warn(
                    "AI create session {} charge failed; session proceeds unbilled: {}",
                    session.getSessionId(),
                    e.getMessage());
        }
    }

    @DELETE
    @Path("/sessions/{sessionId}")
    public ResponseEntity<Void> deleteSession(@RestPath String sessionId) {
        sessionService.deleteSessionForCurrentUser(sessionId);
        return ResponseEntity.noContent().build();
    }

    @GET
    @Path("/sessions/{sessionId}")
    @ReadOnlyTransactional
    public ResponseEntity<AiCreateSessionResponse> getSession(@RestPath String sessionId) {
        AiCreateSession session = sessionService.getSessionForCurrentUser(sessionId);
        return ResponseEntity.ok(toResponse(session));
    }

    @GET
    @Path("/sessions")
    @ReadOnlyTransactional
    public ResponseEntity<List<AiCreateSessionSummary>> listSessions(@RestQuery @DefaultValue("0") int page,
            @RestQuery @DefaultValue("10") int size,
            @RestQuery @DefaultValue("false") boolean includeDrafts) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(size, 50));
        List<AiCreateSessionRepository.AiCreateSessionSummaryProjection> sessions =
                sessionService.listSessionSummariesForCurrentUser(
                        stirling.software.proprietary.data.PageRequest.of(safePage, safeSize),
                        includeDrafts);
        return ResponseEntity.ok(sessions.stream().map(this::toSummary).toList());
    }

    @POST
    @Path("/sessions/{sessionId}/outline")
    public ResponseEntity<AiCreateSessionResponse> updateOutline(@RestPath String sessionId,
            OutlineRequest request) {
        if (request.outlineText() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Outline text is required");
        }
        // Allow empty string to indicate "use AI-generated outline"
        String constraintsPayload = null;
        if (request.constraints() != null) {
            try {
                constraintsPayload = objectMapper.writeValueAsString(request.constraints());
            } catch (JacksonException exc) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Invalid constraints payload", exc);
            }
        }
        AiCreateSession session =
                sessionService.updateOutline(
                        sessionId,
                        request.outlineText(),
                        request.outlineFilename(),
                        constraintsPayload);
        return ResponseEntity.ok(toResponse(session));
    }

    @POST
    @Path("/sessions/{sessionId}/reprompt")
    public ResponseEntity<AiCreateSessionResponse> reprompt(@RestPath String sessionId,
            RepromptRequest request) {
        if (request.prompt() == null || request.prompt().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Prompt is required");
        }
        AiCreateSession session = sessionService.reprompt(sessionId, request.prompt());
        return ResponseEntity.ok(toResponse(session));
    }

    @POST
    @Path("/sessions/{sessionId}/draft")
    public ResponseEntity<AiCreateSessionResponse> updateDraft(@RestPath String sessionId,
            DraftRequest request) {
        if (request.draftSections() == null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Draft sections are required");
        }
        // Allow empty list to indicate "use AI-generated sections"
        String payload;
        try {
            payload = objectMapper.writeValueAsString(request.draftSections());
        } catch (JacksonException exc) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Invalid draft sections payload", exc);
        }
        AiCreateSession session = sessionService.updateDraftSections(sessionId, payload);
        return ResponseEntity.ok(toResponse(session));
    }

    @POST
    @Path("/sessions/{sessionId}/template")
    public ResponseEntity<AiCreateSessionResponse> updateTemplate(@RestPath String sessionId,
            TemplateRequest request) {
        if ((request.docType() == null || request.docType().isBlank())
                && (request.templateId() == null || request.templateId().isBlank())) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "docType or templateId is required");
        }
        AiCreateSession session =
                sessionService.updateTemplate(sessionId, request.docType(), request.templateId());
        return ResponseEntity.ok(toResponse(session));
    }

    @POST
    @Path("/sessions/{sessionId}/fields")
    public ResponseEntity<StreamingResponseBody> fillFields(@RestPath String sessionId,
            @Context HttpServletRequest request) {
        sessionService.getSessionForCurrentUser(sessionId);
        log.info("AI create fillFields sessionId={}", sessionId);
        return proxy("POST", "/api/create/sessions/" + sessionId + "/fields", request, false);
    }

    @GET
    @Path("/sessions/{sessionId}/stream")
    @Produces(MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseEntity<StreamingResponseBody> stream(@RestPath String sessionId,
            @Context HttpServletRequest request) {
        sessionService.getSessionForCurrentUser(sessionId);
        return proxy("GET", "/api/create/sessions/" + sessionId + "/stream", request, true);
    }

    private ResponseEntity<StreamingResponseBody> proxy(
            String method, String path, HttpServletRequest request, boolean acceptEventStream) {
        try {
            HttpResponse<InputStream> response =
                    proxyService.forward(method, path, request, acceptEventStream);
            HttpHeaders headers = new HttpHeaders();
            copyHeader(response, headers, HttpHeaders.CONTENT_TYPE);
            copyHeader(response, headers, HttpHeaders.CACHE_CONTROL);
            copyHeader(response, headers, "X-Accel-Buffering");
            copyHeader(response, headers, HttpHeaders.CONTENT_DISPOSITION);
            copyHeader(response, headers, HttpHeaders.CONTENT_LENGTH);
            if (acceptEventStream && !headers.containsHeader(HttpHeaders.CONTENT_TYPE)) {
                headers.set(HttpHeaders.CONTENT_TYPE, MediaType.TEXT_EVENT_STREAM_VALUE);
            }

            StreamingResponseBody body =
                    outputStream -> {
                        try (InputStream inputStream = response.body()) {
                            inputStream.transferTo(outputStream);
                        }
                    };
            HttpStatus status =
                    Optional.ofNullable(HttpStatus.resolve(response.statusCode()))
                            .orElse(HttpStatus.BAD_GATEWAY);
            return new ResponseEntity<>(body, headers, status);
        } catch (Exception exc) {
            log.error("AI create proxy failed path={}", path, exc);
            StreamingResponseBody body =
                    outputStream ->
                            outputStream.write("{\"error\":\"AI backend unavailable\"}".getBytes());
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            return new ResponseEntity<>(body, headers, HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    private void copyHeader(HttpResponse<?> response, HttpHeaders headers, String headerName) {
        response.headers()
                .firstValue(headerName)
                .ifPresent(value -> headers.set(headerName, value));
    }

    public record CreateSessionRequest(
            String prompt,
            String docType,
            String templateId,
            String templateTex,
            String previewTex) {}

    public record CreateSessionResponse(String sessionId) {}

    public record OutlineRequest(
            String outlineText, String outlineFilename, Map<String, Object> constraints) {}

    public record RepromptRequest(String prompt) {}

    public record DraftRequest(List<DraftSection> draftSections) {}

    public record DraftSection(String label, String value) {}

    public record TemplateRequest(String docType, String templateId) {}

    public record AiCreateSessionResponse(
            String sessionId,
            String userId,
            String docType,
            String templateId,
            String templateTex,
            String previewTex,
            String promptInitial,
            String promptLatest,
            String outlineText,
            String outlineFilename,
            boolean outlineApproved,
            Map<String, Object> outlineConstraints,
            List<DraftSection> draftSections,
            String polishedLatex,
            String pdfUrl,
            Instant createdAt,
            Instant updatedAt,
            String status) {}

    public record AiCreateSessionSummary(
            String sessionId,
            String docType,
            String templateId,
            String promptLatest,
            String promptInitial,
            String status,
            String pdfUrl,
            Instant createdAt,
            Instant updatedAt) {}

    private AiCreateSessionResponse toResponse(AiCreateSession session) {
        return new AiCreateSessionResponse(
                session.getSessionId(),
                session.getUserId(),
                session.getDocType(),
                session.getTemplateId(),
                session.getTemplateTex(),
                session.getPreviewTex(),
                session.getPromptInitial(),
                session.getPromptLatest(),
                session.getOutlineText(),
                session.getOutlineFilename(),
                session.isOutlineApproved(),
                parseOutlineConstraints(session.getOutlineConstraints()),
                parseDraftSections(session.getDraftSections()),
                session.getPolishedLatex(),
                session.getPdfUrl(),
                session.getCreatedAt(),
                session.getUpdatedAt(),
                session.getStatus() != null ? session.getStatus().name() : null);
    }

    private AiCreateSessionSummary toSummary(AiCreateSession session) {
        return new AiCreateSessionSummary(
                session.getSessionId(),
                session.getDocType(),
                session.getTemplateId(),
                session.getPromptLatest(),
                session.getPromptInitial(),
                session.getStatus() != null ? session.getStatus().name() : null,
                session.getPdfUrl(),
                session.getCreatedAt(),
                session.getUpdatedAt());
    }

    private AiCreateSessionSummary toSummary(
            AiCreateSessionRepository.AiCreateSessionSummaryProjection session) {
        return new AiCreateSessionSummary(
                session.getSessionId(),
                session.getDocType(),
                session.getTemplateId(),
                session.getPromptLatest(),
                session.getPromptInitial(),
                session.getStatus() != null ? session.getStatus().name() : null,
                session.getPdfUrl(),
                session.getCreatedAt(),
                session.getUpdatedAt());
    }

    private List<DraftSection> parseDraftSections(String payload) {
        if (payload == null || payload.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(
                    payload,
                    objectMapper
                            .getTypeFactory()
                            .constructCollectionType(List.class, DraftSection.class));
        } catch (JacksonException exc) {
            log.warn("Failed to parse draft sections payload", exc);
            return null;
        }
    }

    private Map<String, Object> parseOutlineConstraints(String payload) {
        if (payload == null || payload.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(
                    payload,
                    objectMapper
                            .getTypeFactory()
                            .constructMapType(Map.class, String.class, Object.class));
        } catch (JacksonException exc) {
            log.warn("Failed to parse outline constraints payload", exc);
            return null;
        }
    }
}
