package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class ExtractImageScansRequest {
    @RestForm
    @Schema(
            description = "The input file containing image scans",
            required = true,
            format = "binary")
    private FileUpload fileInput;

    @RestForm
    @Schema(
            description = "The angle threshold for the image scan extraction",
            required = true,
            defaultValue = "10")
    private int angleThreshold = 10;

    @RestForm
    @Schema(
            description = "The tolerance for the image scan extraction",
            required = true,
            defaultValue = "30")
    private int tolerance = 30;

    @RestForm
    @Schema(
            description = "The minimum area for the image scan extraction",
            required = true,
            defaultValue = "10000")
    private int minArea = 10000;

    @RestForm
    @Schema(
            description = "The minimum contour area for the image scan extraction",
            required = true,
            defaultValue = "500")
    private int minContourArea = 500;

    @RestForm
    @Schema(
            description = "The border size for the image scan extraction",
            required = true,
            defaultValue = "1")
    private int borderSize = 1;

    public MultipartFile getFileInput() {
        return MultipartFiles.of(fileInput);
    }
}
