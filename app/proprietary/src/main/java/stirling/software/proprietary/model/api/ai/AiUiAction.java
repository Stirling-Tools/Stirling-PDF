package stirling.software.proprietary.model.api.ai;

import java.util.ArrayList;
import java.util.List;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

/**
 * One step for the frontend to run on screen, from a {@code ui_actions} outcome. Java runs none of
 * these; it passes them through. Which fields are set depends on {@link #type}, matching the {@code
 * UiAction} union in {@code engine/src/stirling/contracts/ui_actions.py}.
 */
@Data
@Schema(description = "A UI action for the frontend to run")
public class AiUiAction {

    @Schema(description = "open_tool or load_files", example = "load_files")
    private String type;

    @Schema(description = "Frontend tool id for open_tool", example = "sign")
    private String tool;

    @Schema(description = "Frontend ids of the library files to load, for load_files")
    private List<String> fileIds = new ArrayList<>();
}
