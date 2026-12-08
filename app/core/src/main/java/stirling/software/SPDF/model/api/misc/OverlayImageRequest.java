package stirling.software.SPDF.model.api.misc;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode(callSuper = true)
public class OverlayImageRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "The image to draw (raster or SVG), at native size",
            required = true,
            format = "binary")
    private FileUpload imageFile;

    @RestForm
    @Schema(
            description = "X of the image's lower-left corner in PDF user-space points",
            required = true,
            defaultValue = "0")
    private float x;

    @RestForm
    @Schema(
            description = "Y of the image's lower-left corner in PDF user-space points",
            required = true,
            defaultValue = "0")
    private float y;

    @Schema(
            description = "Draw the image on every page; when false, only on page 1.",
            required = true,
            defaultValue = "false")
    @RestForm
    private Boolean everyPage = false;

    public MultipartFile getImageFile() {
        return MultipartFiles.of(imageFile);
    }
}
