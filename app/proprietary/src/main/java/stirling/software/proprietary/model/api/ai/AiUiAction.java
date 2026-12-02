package stirling.software.proprietary.model.api.ai;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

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

    @Schema(
            description = "open_view, open_tool, open_hand_over_tool, select_files or go_to_page",
            example = "open_tool")
    private String type;

    @Schema(description = "Target view for open_view", example = "pageEditor")
    private String view;

    @Schema(description = "Backend operation for open_tool", example = "/api/v1/misc/compress-pdf")
    private String operation;

    @Schema(description = "Frontend tool id for open_hand_over_tool", example = "sign")
    private String tool;

    @Schema(description = "Frontend file ids the action applies to")
    private List<String> fileIds = new ArrayList<>();

    @Schema(description = "Frontend file id for go_to_page")
    private String fileId;

    @Schema(description = "1-based page for go_to_page")
    private Integer page;

    @Schema(
            description =
                    "Settings the AI chose for open_tool, keyed by the operation's parameter names."
                            + " Only the settings it changed; never secrets.")
    private Map<String, Object> parameters;
}
