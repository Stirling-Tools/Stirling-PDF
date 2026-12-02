package stirling.software.proprietary.model.api.ai;

import io.swagger.v3.oas.annotations.media.Schema;

import lombok.Data;

@Data
@Schema(description = "A file open in the user's workbench, identified by the frontend's own id")
public class AiWorkbenchFile {

    @Schema(description = "Frontend file id; UI actions name files by this id")
    private String id;

    private String name;

    private boolean selected;

    private Integer pageCount;
}
