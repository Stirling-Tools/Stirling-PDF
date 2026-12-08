package stirling.software.proprietary.security.model.api.user;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class UpdateUserUsername extends UsernameAndPass {

    @Schema(description = "new username for user")
    private String newUsername;
}
