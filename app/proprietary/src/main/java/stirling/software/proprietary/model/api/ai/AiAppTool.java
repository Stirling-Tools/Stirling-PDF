package stirling.software.proprietary.model.api.ai;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

@Data
@Schema(description = "A tool the frontend can open")
public class AiAppTool {

    @Schema(description = "Frontend tool id", example = "sign")
    private String id;

    @Schema(description = "Display name", example = "Sign")
    private String name;
}
