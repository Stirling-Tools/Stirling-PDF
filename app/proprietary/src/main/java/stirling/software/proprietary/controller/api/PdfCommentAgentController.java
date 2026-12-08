package stirling.software.proprietary.controller.api;

import java.io.IOException;
import java.util.regex.Pattern;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.parameters.Parameter;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.service.AiFeatureGate;
import stirling.software.proprietary.service.AiToolResponseHeaders;
import stirling.software.proprietary.service.PdfCommentAgentOrchestrator;
import stirling.software.proprietary.service.PdfCommentAgentOrchestrator.AnnotatedPdf;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Public entry point for the PDF Comment Agent (pdfCommentAgent).
 *
 * <p>Accepts a PDF and a natural-language prompt, delegates to {@link PdfCommentAgentOrchestrator}
 * which consults the Python engine and applies {@code PDAnnotationText} sticky-note annotations,
 * then streams the annotated PDF back in the response body. This shape matches the rest of the
 * Stirling tool endpoints ({@code /api/v1/misc/*}, {@code /api/v1/general/*}) and is what the AI
 * workflow orchestrator expects when dispatching this tool as a plan step.
 *
 * <p>The raw PDF never leaves Java. Python only receives positioned text chunks.
 */
@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/ai/tools")
@RequiredArgsConstructor
@Tag(name = "AI Tools", description = "Dispatchable AI-backed tools.")
public class PdfCommentAgentController {

    private static final Pattern NEWLINE_PATTERN = Pattern.compile("[\\r\\n]");
    private final PdfCommentAgentOrchestrator orchestrator;
    private final ObjectMapper objectMapper;
    private final AiFeatureGate aiFeatureGate;

    @POST
    @Path("/pdf-comment-agent")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @Produces(MediaType.APPLICATION_PDF_VALUE)
    @Operation(
            summary = "Annotate a PDF with AI-generated sticky-note comments",
            description =
                    """
                    Runs the PDF Comment Agent against the supplied PDF. Java extracts positioned
                    text chunks from the document, ships them (with the user's prompt) to the
                    AI engine, then applies the returned comments as standard PDF Text
                    annotations (sticky notes) anchored to the relevant chunks.

                    The annotated PDF is streamed back in the response body with
                    Content-Type: application/pdf.
                    """)
    public ResponseEntity<Resource> pdfCommentAgent(
            @NotNull
                    @Parameter(description = "The PDF document to annotate", required = true)
                    @RestForm("fileInput")
                    FileUpload fileInputUpload,
            @NotNull
                    @Parameter(
                            description =
                                    "Natural-language instructions for the AI — what to comment on",
                            required = true)
                    @NotNull
                    @RestForm
                    String prompt)
            throws IOException {
        MultipartFile fileInput = MultipartFiles.of(fileInputUpload);
        aiFeatureGate.requirePdfComment();

        String originalFilename = fileInput.getOriginalFilename();
        String safeName =
                originalFilename != null
                        ? NEWLINE_PATTERN.matcher(originalFilename).replaceAll("_")
                        : "<unnamed>";
        log.info(
                "[pdf-comment-agent] request file={} promptLen={}",
                safeName,
                prompt == null ? 0 : prompt.length());

        // ResponseStatusException (validation errors) propagates to Spring's default handler;
        // IOException is re-thrown to produce a 500. Other RuntimeExceptions likewise propagate.
        AnnotatedPdf annotated = orchestrator.applyComments(fileInput, prompt);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDispositionFormData("attachment", annotated.fileName());
        headers.setContentLength(annotated.bytes().length);
        headers.set(AiToolResponseHeaders.TOOL_REPORT, buildReportHeader(annotated));
        return ResponseEntity.ok().headers(headers).body(new ByteArrayResource(annotated.bytes()));
    }

    /**
     * Build the metadata JSON surfaced in {@link AiToolResponseHeaders#TOOL_REPORT} alongside the
     * annotated PDF. Kept small (fits comfortably in a header): counts and the agent's rationale so
     * a chat UI can show "Added 3 comments: <rationale>" alongside the downloaded file.
     */
    private String buildReportHeader(AnnotatedPdf annotated) {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("annotationsApplied", annotated.annotationsApplied());
        node.put("instructionsReceived", annotated.instructionsReceived());
        if (annotated.rationale() != null) {
            node.put("rationale", annotated.rationale());
        }
        try {
            return objectMapper.writeValueAsString(node);
        } catch (Exception e) {
            log.warn("Failed to serialise pdf-comment-agent report header: {}", e.getMessage());
            return "{\"annotationsApplied\":" + annotated.annotationsApplied() + "}";
        }
    }
}
