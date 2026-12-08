package stirling.software.proprietary.model.api.audit;

import java.time.LocalDate;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestQuery;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.NoArgsConstructor;

import stirling.software.proprietary.security.config.EnterpriseEndpoint;

@Data
@EnterpriseEndpoint
@NoArgsConstructor
@AllArgsConstructor
@EqualsAndHashCode
public class AuditDateExportRequest {

    @RestQuery
    @Schema(description = "Start date for the export range", example = "2025-01-01")
    private LocalDate startDate;

    @RestQuery
    @Schema(description = "End date for the export range", example = "2025-12-31")
    private LocalDate endDate;
}
