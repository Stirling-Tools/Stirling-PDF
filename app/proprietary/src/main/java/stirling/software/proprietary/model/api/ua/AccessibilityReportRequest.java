package stirling.software.proprietary.model.api.ua;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class AccessibilityReportRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "Profile to check against",
            defaultValue = "ua1",
            enumeration = {"ua1", "ua2"})
    private String profile = "ua1";
}
