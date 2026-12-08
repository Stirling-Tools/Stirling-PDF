package stirling.software.SPDF.controller.api.misc;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Set;

import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.graphics.PDXObject;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.api.PDFFile;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/general")
@Tag(
        name = "General",
        description =
                """
                Page-level PDF editing: split, merge, rotate, crop, rearrange, and scale pages.
                These endpoints handle most daily "I opened a PDF editor just to…" type tasks.

                Typical uses:
                • Split a large PDF into smaller files (by pages, chapters, or size)
                • Merge several PDFs into one report or pack
                • Rotate or reorder pages before sending or archiving
                • Turn a multi-page document into one long scrolling page
                """)
@Slf4j
@RequiredArgsConstructor
public class RemoveImagesController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @POST
    @Path("/remove-image-pdf")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Remove images from PDF",
            description =
                    "This endpoint removes all embedded images from a PDF file and returns the"
                            + " modified document.")
    public ResponseEntity<Resource> removeImages(@BeanParam PDFFile request) throws IOException {

        MultipartFile inputFile = request.getFileInput();

        try (PDDocument pdfDoc = pdfDocumentFactory.load(request)) {

            int totalPages = pdfDoc.getNumberOfPages();
            int imagesRemoved = 0;
            // Resources are shared between pages and forms; process each dictionary once
            Set<COSDictionary> visited = Collections.newSetFromMap(new IdentityHashMap<>());

            for (int pageIndex = 0; pageIndex < totalPages; pageIndex++) {
                PDPage currentPage = pdfDoc.getPage(pageIndex);
                imagesRemoved += removeImagesFromResources(currentPage.getResources(), visited);
            }

            log.info("Removed {} images from PDF with {} pages", imagesRemoved, totalPages);

            TempFile tempOut = tempFileManager.createManagedTempFile(".pdf");
            try {
                pdfDoc.save(tempOut.getFile());
            } catch (IOException e) {
                tempOut.close();
                throw e;
            }

            return WebResponseUtils.pdfFileToWebResponse(
                    tempOut,
                    GeneralUtils.generateFilename(inputFile.getOriginalFilename(), ".pdf"));

        } catch (IOException e) {
            throw ExceptionUtils.handlePdfException(e, "during image removal");
        }
    }

    private int removeImagesFromResources(PDResources resources, Set<COSDictionary> visited)
            throws IOException {
        if (resources == null || !visited.add(resources.getCOSObject())) {
            return 0;
        }

        COSDictionary xObjects = resources.getCOSObject().getCOSDictionary(COSName.XOBJECT);
        if (xObjects == null) {
            return 0;
        }

        int imagesRemoved = 0;
        // Create snapshot to safely iterate while removing
        List<COSName> names = new ArrayList<>(xObjects.keySet());

        for (COSName name : names) {
            try {
                PDXObject xObject = resources.getXObject(name);
                if (xObject == null) {
                    continue;
                }

                // Remove direct images
                if (xObject instanceof PDImageXObject) {
                    xObjects.removeItem(name);
                    imagesRemoved++;
                    log.debug("Removed image: {}", name.getName());
                }
                // Recursively process nested form XObjects
                else if (xObject instanceof PDFormXObject form) {
                    imagesRemoved += removeImagesFromResources(form.getResources(), visited);
                }
            } catch (IOException e) {
                log.warn("Error processing XObject {}: {}", name.getName(), e.getMessage());
            }
        }

        return imagesRemoved;
    }
}
