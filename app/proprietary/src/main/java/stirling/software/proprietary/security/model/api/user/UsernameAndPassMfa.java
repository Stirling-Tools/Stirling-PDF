package stirling.software.proprietary.security.model.api.user;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class UsernameAndPassMfa extends UsernameAndPass {

    @Schema(description = "6-digit authentication code from authenticator app", example = "123456")
    private String mfaCode;
}
