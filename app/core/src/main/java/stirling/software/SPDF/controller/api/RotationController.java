package stirling.software.SPDF.controller.api;

import java.io.IOException;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.general.RotatePDFRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.GeneralApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.PdfPage;
import stirling.software.jpdfium.doc.PdfPageEditor;
import stirling.software.jpdfium.exception.PdfPasswordException;
import stirling.software.jpdfium.model.SaveOptions;

@GeneralApi
@RequiredArgsConstructor
public class RotationController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/rotate-pdf",
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Rotate all pages clockwise by 0, 90, 180 or 270 degrees",
            description =
                    "Adds the angle (a multiple of 90) to every page's rotation. For"
                            + " per-page rotation in automated workflows, use auto-rotate-pdf with"
                            + " pageRotations.")
    public ResponseEntity<Resource> rotatePDF(@ModelAttribute RotatePDFRequest request)
            throws IOException {
        MultipartFile pdfFile = request.getFileInput();
        Integer angle = request.getAngle();

        if (angle == null || angle % 90 != 0) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.angleNotMultipleOf90", "Angle must be a multiple of 90");
        }

        TempFile tempOutputFile = null;
        try (TempFile tempInputFile = tempFileManager.createManagedTempFile(".pdf")) {
            // transferTo moves the container's spooled upload instead of copying it a second time.
            pdfFile.transferTo(tempInputFile.getFile().getAbsoluteFile());
            boolean needsPdfBoxDecrypt = false;
            try (PdfDocument document = PdfDocument.open(tempInputFile.getPath())) {
                if (document.securityHandlerRevision() >= 0) {
                    needsPdfBoxDecrypt = true;
                } else {
                    rotateInPlace(document, angle);
                    tempOutputFile = saveRotated(document);
                }
            } catch (PdfPasswordException e) {
                needsPdfBoxDecrypt = true;
            }
            if (needsPdfBoxDecrypt) {
                // Encrypted or owner-restricted uploads need the PDFBox factory to strip
                // restrictions and stamp default metadata before JPDFium can rewrite them.
                try (PDDocument source = pdfDocumentFactory.load(tempInputFile.getFile());
                        TempFile decryptedInput = tempFileManager.createManagedTempFile(".pdf")) {
                    source.save(decryptedInput.getFile());
                    try (PdfDocument document = PdfDocument.open(decryptedInput.getPath())) {
                        rotateInPlace(document, angle);
                        tempOutputFile = saveRotated(document);
                    }
                }
            }

            ResponseEntity<Resource> response =
                    WebResponseUtils.pdfFileToWebResponse(
                            tempOutputFile,
                            GeneralUtils.generateFilename(
                                    pdfFile.getOriginalFilename(), "_rotated.pdf"));
            tempOutputFile = null;
            return response;
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (RuntimeException | LinkageError e) {
            throw new IOException("JPDFium rotate failed", e);
        } finally {
            if (tempOutputFile != null) {
                tempOutputFile.close();
            }
        }
    }

    private static void rotateInPlace(PdfDocument document, int angle) {
        int quarterTurns = Math.floorMod(angle / 90, 4);
        if (quarterTurns == 0) {
            return;
        }
        for (int i = 0; i < document.pageCount(); i++) {
            try (PdfPage page = document.page(i)) {
                int rotation = Math.floorMod(page.rotation() + quarterTurns, 4);
                PdfPageEditor.setRotation(page.rawHandle(), rotation);
            }
        }
        document.markContentModified();
    }

    private TempFile saveRotated(PdfDocument document) throws IOException {
        TempFile output = tempFileManager.createManagedTempFile(".pdf");
        try {
            document.saveTo(output.getFile().toPath(), SaveOptions.validated());
            return output;
        } catch (RuntimeException e) {
            output.close();
            throw e;
        }
    }
}
