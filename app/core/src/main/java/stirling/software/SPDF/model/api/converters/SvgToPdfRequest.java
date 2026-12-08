package stirling.software.SPDF.model.api.converters;

import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class SvgToPdfRequest {

    @RestForm
    @Schema(
            description =
                    "The SVG file(s) to be converted to PDF. "
                            + "SVGs are scalable and have inherent dimensions - the conversion uses these dimensions "
                            + "to determine the PDF page size. If dimensions are not specified in the SVG, A4 size is used.",
            required = true)
    private List<FileUpload> fileInput;

    @RestForm
    @Schema(
            description =
                    "Whether to combine all SVG files into a single PDF (each SVG as a separate page) "
                            + "or create separate PDF files for each SVG.",
            required = true,
            defaultValue = "false")
    private Boolean combineIntoSinglePdf = false;

    public MultipartFile[] getFileInput() {
        return fileInput == null
                ? null
                : MultipartFiles.of(fileInput).toArray(new MultipartFile[0]);
    }

    public void setFileInput(MultipartFile[] fileInput) {
        this.fileInput =
                fileInput == null ? null : new java.util.ArrayList<>(java.util.List.of(fileInput));
    }
}
