package stirling.software.proprietary.model.api.audit;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestQuery;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.proprietary.security.config.EnterpriseEndpoint;

/** Request object used for querying audit events. */
@Data
@EnterpriseEndpoint
@EqualsAndHashCode(callSuper = true)
public class AuditDataRequest extends AuditExportRequest {

    @RestQuery
    @Schema(description = "Page number for pagination", example = "0", defaultValue = "0")
    private int page = 0;

    @RestQuery
    @Schema(description = "Page size for pagination", example = "30", defaultValue = "30")
    private int size = 30;
}
