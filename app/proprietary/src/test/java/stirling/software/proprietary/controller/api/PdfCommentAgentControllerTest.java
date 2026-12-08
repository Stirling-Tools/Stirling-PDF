package stirling.software.proprietary.controller.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcRequestBuilders.multipart;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcResultMatchers.content;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcResultMatchers.header;
import static stirling.software.proprietary.testsupport.forka.mvc.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.InMemoryMultipartFile;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.service.AiFeatureGate;
import stirling.software.proprietary.service.PdfCommentAgentOrchestrator;
import stirling.software.proprietary.service.PdfCommentAgentOrchestrator.AnnotatedPdf;
import stirling.software.proprietary.testsupport.forka.mvc.MockMvc;
import stirling.software.proprietary.testsupport.forka.mvc.MockMvcBuilders;

import tools.jackson.databind.json.JsonMapper;

/**
 * Controller tests for {@link PdfCommentAgentController}. The orchestrator is mocked so the test
 * never hits the engine or real filesystem.
 */
@ExtendWith(MockitoExtension.class)
class PdfCommentAgentControllerTest {

    @Mock private PdfCommentAgentOrchestrator orchestrator;
    @Mock private AiFeatureGate aiFeatureGate;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        PdfCommentAgentController controller =
                new PdfCommentAgentController(
                        orchestrator, JsonMapper.builder().build(), aiFeatureGate);
        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void acceptsValidPdfAndReturnsAnnotatedBytes() throws Exception {
        InMemoryMultipartFile pdfFile =
                new InMemoryMultipartFile(
                        "fileInput",
                        "input.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        "%PDF-1.4\n%%EOF".getBytes());

        byte[] annotatedBytes = "%PDF-1.4\n<annotated>\n%%EOF".getBytes();
        AnnotatedPdf stub = new AnnotatedPdf(annotatedBytes, "input-commented.pdf", 2, 2, "ok");
        when(orchestrator.applyComments(any(MultipartFile.class), eq("flag dates")))
                .thenReturn(stub);

        mockMvc.perform(
                        multipart("/api/v1/ai/tools/pdf-comment-agent")
                                .file(pdfFile)
                                .param("prompt", "flag dates"))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_PDF))
                .andExpect(
                        header().string(
                                        "Content-Disposition",
                                        org.hamcrest.Matchers.containsString(
                                                "input-commented.pdf")))
                .andExpect(content().bytes(annotatedBytes));

        verify(orchestrator).applyComments(any(MultipartFile.class), eq("flag dates"));
    }

    @Test
    void propagatesOrchestratorBadRequestForNonPdfUpload() throws Exception {
        // The controller delegates validation to the orchestrator; a ResponseStatusException
        // thrown by the orchestrator should propagate to Spring as a 400.
        InMemoryMultipartFile notPdf =
                new InMemoryMultipartFile(
                        "fileInput", "input.txt", MediaType.TEXT_PLAIN_VALUE, "hello".getBytes());
        when(orchestrator.applyComments(any(MultipartFile.class), eq("whatever")))
                .thenThrow(
                        new ResponseStatusException(
                                HttpStatus.BAD_REQUEST,
                                "Only application/pdf uploads are supported"));

        mockMvc.perform(
                        multipart("/api/v1/ai/tools/pdf-comment-agent")
                                .file(notPdf)
                                .param("prompt", "whatever"))
                .andExpect(status().isBadRequest());

        verify(orchestrator).applyComments(any(MultipartFile.class), eq("whatever"));
    }

    @Test
    void rejectsMissingFileInput() throws Exception {
        mockMvc.perform(multipart("/api/v1/ai/tools/pdf-comment-agent").param("prompt", "test"))
                .andExpect(status().is4xxClientError());

        verify(orchestrator, never()).applyComments(any(), anyString());
    }

    @Test
    void returnsServiceUnavailableWhenPdfCommentFeatureDisabled() throws Exception {
        doThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE))
                .when(aiFeatureGate)
                .requirePdfComment();
        InMemoryMultipartFile pdfFile =
                new InMemoryMultipartFile(
                        "fileInput",
                        "input.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        "%PDF-1.4\n%%EOF".getBytes());

        mockMvc.perform(
                        multipart("/api/v1/ai/tools/pdf-comment-agent")
                                .file(pdfFile)
                                .param("prompt", "flag dates"))
                .andExpect(status().isServiceUnavailable());

        verify(orchestrator, never()).applyComments(any(), anyString());
    }

    @Test
    void rejectsMissingPromptParameter() throws Exception {
        InMemoryMultipartFile pdfFile =
                new InMemoryMultipartFile(
                        "fileInput",
                        "input.pdf",
                        MediaType.APPLICATION_PDF_VALUE,
                        "%PDF-1.4\n%%EOF".getBytes());

        mockMvc.perform(multipart("/api/v1/ai/tools/pdf-comment-agent").file(pdfFile))
                .andExpect(status().is4xxClientError());

        verify(orchestrator, never()).applyComments(any(), anyString());
    }
}
