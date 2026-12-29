package stirling.software.SPDF.controller.api.misc;

import java.io.IOException;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.CloseableScope;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.officeconvert.pdfa.FontEmbedder;

/**
 * Embeds the fonts a document uses but does not carry. Only font resources are rewritten, never
 * content streams, so marked content and the structure tree that points into it survive.
 */
@MiscApi
@Slf4j
@RequiredArgsConstructor
public class EmbedFontsController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/embed-fonts",
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Embed missing fonts",
            description =
                    "Embeds every font the document uses but does not include, drawn from an"
                            + " installed font at the original character widths, so the layout"
                            + " does not move. Page content and tags are left untouched. Fails"
                            + " without changing anything if no installed font has every"
                            + " character a font uses.")
    public ResponseEntity<Resource> embedFonts(@ModelAttribute PDFFile request) throws IOException {
        if (request.getFileInput() == null || request.getFileInput().isEmpty()) {
            throw ExceptionUtils.createPdfFileRequiredException();
        }
        try (CloseableScope scope = new CloseableScope()) {
            PDDocument document = scope.own(pdfDocumentFactory.load(request));
            FontEmbedder.Result result = FontEmbedder.embedMissing(document);
            rejectUnusable(result);
            log.info(
                    "Embedded {} font(s); {} could not be embedded: {}",
                    result.embedded().size(),
                    result.failed().size(),
                    result.failed());
            String filename =
                    GeneralUtils.generateFilename(
                            request.getFileInput().getOriginalFilename(), ".pdf");
            return scope.transfer(WebResponseUtils.streamingPdfToWebResponse(document, filename));
        }
    }

    /** A stand-in font draws the characters it lacks as nothing, so that text would vanish. */
    private static void rejectUnusable(FontEmbedder.Result result) {
        if (!result.incomplete().isEmpty()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.fontEmbedIncomplete",
                    "No installed font has every character these fonts use, so embedding them"
                            + " would blank part of the text: {0}",
                    String.join("; ", result.incomplete()));
        }
        if (result.embedded().isEmpty() && !result.failed().isEmpty()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.fontEmbedFailed",
                    "The fonts could not be embedded: {0}",
                    String.join("; ", result.failed()));
        }
    }
}
