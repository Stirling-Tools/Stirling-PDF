package stirling.software.proprietary.model.api.ai;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.server.multipart.FormValue;

import jakarta.validation.constraints.NotBlank;

import lombok.Data;

import stirling.software.common.web.MultipartRequests;

@Data
@Schema(description = "Run an AI workflow")
public class AiWorkflowRequest {

    // Bound from fileInputs[i].fileInput parts on first read (no indexed binding in Quarkus REST)
    @Schema(description = "The input PDF files")
    private List<AiWorkflowFileInput> fileInputs;

    @RestForm
    @NotBlank
    @Schema(description = "The user message to orchestrate", example = "Summarise these documents")
    private String userMessage;

    // Bound from conversationHistory[i].role / .content parts on first read
    @Schema(
            description =
                    "Prior chat messages exchanged between the user and the assistant, ordered"
                            + " oldest-first. Excludes the current userMessage.")
    private List<AiConversationMessage> conversationHistory;

    @RestForm
    @Schema(description = "IETF language tag the reply should be written in", example = "fr-FR")
    private String locale;

    /** Reads the indexed parts now; the stream path reads them off the request thread. */
    public void bindIndexedParts() {
        getFileInputs();
        getConversationHistory();
    }

    public List<AiWorkflowFileInput> getFileInputs() {
        if (fileInputs == null) {
            List<AiWorkflowFileInput> bound = new ArrayList<>();
            for (Map<String, FormValue> part : MultipartRequests.indexedParts("fileInputs")) {
                AiWorkflowFileInput input = new AiWorkflowFileInput();
                input.setFileInput(MultipartRequests.file("fileInputs", part.get("fileInput")));
                bound.add(input);
            }
            // Not validated: Spring had no @Valid on these lists
            fileInputs = bound;
        }
        return fileInputs;
    }

    public List<AiConversationMessage> getConversationHistory() {
        if (conversationHistory == null) {
            List<AiConversationMessage> bound = new ArrayList<>();
            for (Map<String, FormValue> part :
                    MultipartRequests.indexedParts("conversationHistory")) {
                AiConversationMessage message = new AiConversationMessage();
                message.setRole(MultipartRequests.text(part.get("role")));
                message.setContent(MultipartRequests.text(part.get("content")));
                bound.add(message);
            }
            conversationHistory = bound;
        }
        return conversationHistory;
    }
}
