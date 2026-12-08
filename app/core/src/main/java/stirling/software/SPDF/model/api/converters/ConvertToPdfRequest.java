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
public class ConvertToPdfRequest {

    @RestForm
    @Schema(description = "The input images to be converted to a PDF file", required = true)
    private List<FileUpload> fileInput;

    @RestForm
    @Schema(
            description = "Option to determine how the image will fit onto the page",
            required = true,
            defaultValue = "fillPage",
            enumeration = {
                "fillPage",
                "fitDocumentToImage",
                "fitDocumentToPage",
                "maintainAspectRatio"
            })
    private String fitOption = "fillPage";

    @RestForm
    @Schema(
            description = "The color type of the output image(s)",
            defaultValue = "color",
            required = true,
            enumeration = {"color", "greyscale", "blackwhite"})
    private String colorType = "color";

    @RestForm
    @Schema(
            description = "Whether to automatically rotate the images to better fit the PDF page",
            required = true,
            defaultValue = "false")
    private Boolean autoRotate = false;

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
