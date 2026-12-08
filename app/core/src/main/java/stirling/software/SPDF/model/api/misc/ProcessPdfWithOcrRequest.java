package stirling.software.SPDF.model.api.misc;

import java.util.ArrayList;
import java.util.List;

import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.jboss.resteasy.reactive.RestForm;

import lombok.Data;
import lombok.EqualsAndHashCode;

import stirling.software.common.model.api.PDFFile;

@Data
@EqualsAndHashCode(callSuper = true)
public class ProcessPdfWithOcrRequest extends PDFFile {

    @RestForm
    @Schema(
            description = "List of languages to use in OCR processing, e.g., 'eng', 'deu'",
            defaultValue = "[\"eng\"]")
    private List<String> languages = new ArrayList<>(List.of("eng"));

    @RestForm
    @Schema(
            description = "Include OCR text in a sidecar text file if set to true",
            defaultValue = "false")
    private boolean sidecar;

    @RestForm
    @Schema(description = "Deskew the input file if set to true", defaultValue = "false")
    private boolean deskew;

    @RestForm
    @Schema(
            description =
                    "Auto-correct page orientation (90/180/270) using Tesseract OSD if set to true",
            defaultValue = "false")
    private boolean rotatePages;

    @RestForm
    @Schema(description = "Clean the input file if set to true", defaultValue = "false")
    private boolean clean;

    @RestForm
    @Schema(description = "Clean the final output if set to true", defaultValue = "false")
    private boolean cleanFinal;

    @RestForm
    @Schema(
            description =
                    "How to treat pages that already contain text: 'skip-text' OCRs only pages"
                            + " without text, 'force-ocr' rasterises and OCRs every page.",
            enumeration = {"skip-text", "force-ocr", "Normal"},
            defaultValue = "skip-text")
    private String ocrType = "skip-text";

    @RestForm
    @Schema(
            description = "Specify the OCR render type, either 'hocr' or 'sandwich'",
            enumeration = {"hocr", "sandwich"},
            defaultValue = "hocr")
    private String ocrRenderType = "hocr";

    @RestForm
    @Schema(
            description = "Remove images from the output PDF if set to true",
            defaultValue = "false")
    private boolean removeImagesAfter;
}
