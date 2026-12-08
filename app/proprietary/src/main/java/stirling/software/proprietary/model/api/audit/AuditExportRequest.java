package stirling.software.proprietary.model.api.audit;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestQuery;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.NoArgsConstructor;

import stirling.software.proprietary.security.config.EnterpriseEndpoint;

/** Request object used for exporting audit data with filters. */
@Data
@EnterpriseEndpoint
@NoArgsConstructor
@AllArgsConstructor
@EqualsAndHashCode(callSuper = true)
public class AuditExportRequest extends AuditDateExportRequest {

    @RestQuery
    @Schema(
            description = "Audit event type to filter by",
            example = "USER_LOGIN",
            enumeration = {
                "USER_LOGIN",
                "USER_LOGOUT",
                "USER_FAILED_LOGIN",
                "USER_PROFILE_UPDATE",
                "SETTINGS_CHANGED",
                "FILE_OPERATION",
                "PDF_PROCESS",
                "HTTP_REQUEST"
            })
    private String type;

    @RestQuery
    @Schema(description = "Principal (username) to filter by", example = "admin")
    private String principal;
}
