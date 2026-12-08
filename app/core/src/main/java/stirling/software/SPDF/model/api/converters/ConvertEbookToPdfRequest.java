package stirling.software.SPDF.model.api.converters;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartFiles;

@Data
@EqualsAndHashCode
public class ConvertEbookToPdfRequest {

    @RestForm
    @Schema(
            description =
                    "The input eBook file to be converted to a PDF file (EPUB, MOBI, AZW3, FB2,"
                            + " TXT, DOCX)",
            required = true)
    private FileUpload fileInput;

    @RestForm
    @Schema(
            description = "Add a generated table of contents to the resulting PDF",
            required = true,
            enumeration = {"true", "false"},
            defaultValue = "false")
    private Boolean includeTableOfContents = false;

    @RestForm
    @Schema(
            description = "Add page numbers to the generated PDF",
            required = true,
            enumeration = {"true", "false"},
            defaultValue = "false")
    private Boolean includePageNumbers = false;

    @RestForm
    @Schema(
            description =
                    "Optimize the PDF for eBook reading (smaller file size, better rendering on"
                            + " eInk devices)",
            enumeration = {"true", "false"},
            defaultValue = "false")
    private Boolean optimizeForEbook = false;

    public MultipartFile getFileInput() {
        return MultipartFiles.of(fileInput);
    }
}
