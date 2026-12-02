package stirling.software.proprietary.model.api.ai;

import java.util.ArrayList;
import java.util.List;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

/**
 * What the user had on screen and in their file library when they sent the message, and the tools
 * the frontend can open. Passed to the AI engine unchanged so it can open tools and load library
 * files by what they are. Holds names and labels only, no document content.
 */
@Data
@Schema(description = "The user's screen, file library and available tools")
public class AiWorkbenchState {

    @Schema(description = "Current workbench view", example = "viewer")
    private String view;

    @Schema(description = "Frontend id of the open tool, if any", example = "compress")
    private String tool;

    private List<AiWorkbenchFile> files = new ArrayList<>();

    private List<AiLibraryFile> library = new ArrayList<>();

    private List<AiAppTool> tools = new ArrayList<>();
}
