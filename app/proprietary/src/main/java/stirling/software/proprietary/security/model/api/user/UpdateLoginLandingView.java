package stirling.software.proprietary.security.model.api.user;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;

@Data
public class UpdateLoginLandingView {

    @Schema(
            description = "Which app to open after signing in",
            enumeration = {"editor", "processor"})
    private String loginLandingView;
}
