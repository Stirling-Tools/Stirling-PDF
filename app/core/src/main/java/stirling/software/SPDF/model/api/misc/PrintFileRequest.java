package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class PrintFileRequest extends PDFFile {

    @Schema(description = "Name of printer to match against", required = true)
    private String printerName;
}
