package stirling.software.SPDF.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PdfToTextOrRTFRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "The output Text or RTF format",
            required = true,
            enumeration = {"rtf", "txt"})
    private String outputFormat;
}
