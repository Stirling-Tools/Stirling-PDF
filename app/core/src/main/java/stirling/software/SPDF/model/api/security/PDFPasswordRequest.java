package stirling.software.SPDF.model.api.security;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.ToString;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PDFPasswordRequest extends PDFFile {

    @RestForm
    @Schema(description = "The password of the PDF file", format = "password")
    @ToString.Exclude
    private String password;
}
