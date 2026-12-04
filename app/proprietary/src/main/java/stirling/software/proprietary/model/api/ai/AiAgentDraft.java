package stirling.software.proprietary.model.api.ai;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

/**
 * A reusable automation the AI engine drafted for the user to review. Nothing is saved or run from
 * it server-side: the client turns it into an automation the user confirms.
 *
 * <p>Mirrors {@code AgentDraft} in {@code engine/src/stirling/contracts/agent_drafts.py}.
 */
@Data
@Schema(description = "Automation drafted by the AI engine, for the user to review and save")
public class AiAgentDraft {

    @Schema(description = "Short name for the automation")
    private String name;

    @Schema(description = "What the automation does")
    private String description;

    @Schema(description = "The goal the automation serves")
    private String objective;

    @Schema(
            description =
                    "Ordered steps. A tool step is {kind: \"tool\", tool: <endpoint path>,"
                            + " parameters: <backend request model>}; an ai_tool step carries an"
                            + " instruction instead of parameters.")
    private List<Map<String, Object>> steps = new ArrayList<>();
}
