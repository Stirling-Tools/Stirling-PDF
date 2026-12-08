package stirling.software.proprietary.model.api.ai;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import jakarta.validation.constraints.NotNull;

import lombok.Data;

import stirling.software.common.web.MultipartFile;

@Data
@Schema(description = "A single PDF file input")
public class AiWorkflowFileInput {

    @NotNull
    @Schema(description = "The input PDF file", format = "binary")
    private MultipartFile fileInput;
}
