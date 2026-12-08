package stirling.software.proprietary.security.model.api.user;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class UpdateUserDetails extends UpdateUserUsername {

    @Schema(description = "new password for user", format = "password", required = true)
    private String newPassword;
}
