package stirling.software.proprietary.security.model.api.user;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode
public class Username {

    @Schema(description = "username of user", required = true)
    private String username;
}
