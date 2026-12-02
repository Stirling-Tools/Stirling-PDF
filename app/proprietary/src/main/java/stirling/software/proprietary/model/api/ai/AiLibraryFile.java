package stirling.software.proprietary.model.api.ai;

import java.util.ArrayList;
import java.util.List;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

@Data
@Schema(description = "A file in the user's stored library, identified by the frontend's own id")
public class AiLibraryFile {

    private String id;

    private String name;

    @Schema(description = "Classification label names", example = "[\"Invoice\"]")
    private List<String> labels = new ArrayList<>();

    @Schema(
            description = "Library categories the labels fall into, as the sidebar groups them",
            example = "[\"Financial\"]")
    private List<String> categories = new ArrayList<>();

    @Schema(description = "When the file was added, as an ISO 8601 date", example = "2026-11-28")
    private String added;

    private boolean inWorkbench;
}
