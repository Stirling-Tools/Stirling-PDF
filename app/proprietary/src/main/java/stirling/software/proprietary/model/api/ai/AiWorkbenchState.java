package stirling.software.proprietary.model.api.ai;

import java.util.ArrayList;
import java.util.List;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

/**
 * What the user had on screen when they sent the message. Passed to the AI engine unchanged so it
 * can resolve "this file" or "this page" and name files in UI actions. Holds no document content.
 */
@Data
@Schema(description = "What the user has on screen: view, open tool, files and viewer page")
public class AiWorkbenchState {

    @Schema(description = "Current workbench view", example = "viewer")
    private String view;

    @Schema(description = "Frontend id of the open tool, if any", example = "compress")
    private String tool;

    private List<AiWorkbenchFile> files = new ArrayList<>();

    @Schema(description = "Frontend id of the file shown in the viewer")
    private String viewerFileId;

    @Schema(description = "1-based page shown in the viewer")
    private Integer viewerPage;
}
