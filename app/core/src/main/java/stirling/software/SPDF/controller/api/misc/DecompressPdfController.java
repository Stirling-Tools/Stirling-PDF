package stirling.software.SPDF.controller.api.misc;

import java.io.IOException;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Set;

import org.apache.pdfbox.cos.*;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.pdfwriter.compress.CompressParameters;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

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
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@MiscApi
@Slf4j
@RequiredArgsConstructor
public class DecompressPdfController {

    private static final long MAX_OUTPUT_BYTES = 3_000_000_000L;

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    @AutoJobPostMapping(
            value = "/decompress-pdf",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Decompress PDF streams",
            description = "Fully decompresses all PDF streams including text content")
    public ResponseEntity<Resource> decompressPdf(@ModelAttribute PDFFile request)
            throws IOException {

        MultipartFile file = request.getFileInput();

        try (TempFile input = tempFileManager.createManagedTempFile(".pdf")) {
            file.transferTo(input.getFile());
            return decompress(input, file.getOriginalFilename());
        }
    }

    private ResponseEntity<Resource> decompress(TempFile input, String filename)
            throws IOException {
        try (PDDocument document = pdfDocumentFactory.loadForGrowth(input.getFile())) {
            // Process all objects in document
            processAllObjects(document);

            // Save with explicit no compression to a temp file
            TempFile tempOut = tempFileManager.createManagedTempFile(".pdf");
            try {
                document.save(tempOut.getFile(), CompressParameters.NO_COMPRESSION);
            } catch (IOException e) {
                tempOut.close();
                throw e;
            }

            // Return the PDF as a streaming response
            return WebResponseUtils.pdfFileToWebResponse(
                    tempOut, GeneralUtils.generateFilename(filename, ".pdf"));
        }
    }

    private void processAllObjects(PDDocument document) {
        Progress progress = new Progress();
        COSDocument cosDoc = document.getDocument();

        // Process all objects in the document
        for (COSObjectKey key : cosDoc.getXrefTable().keySet()) {
            COSObject obj = cosDoc.getObjectFromPool(key);
            processObject(obj, progress);
        }
    }

    private void processObject(COSBase obj, Progress progress) {
        // Skip null objects or already processed objects to avoid infinite recursion
        if (obj == null || progress.processed.contains(obj)) return;
        progress.processed.add(obj);

        if (obj instanceof COSObject cosObj) {
            processObject(cosObj.getObject(), progress);
        } else if (obj instanceof COSDictionary dict) {
            processDictionary(dict, progress);
        } else if (obj instanceof COSArray array) {
            processArray(array, progress);
        }
    }

    private void processDictionary(COSDictionary dict, Progress progress) {
        // Process all dictionary entries
        for (COSName key : dict.keySet()) {
            processObject(dict.getDictionaryObject(key), progress);
        }

        // If this is a stream, decompress it
        if (dict instanceof COSStream stream) {
            progress.addBytes(decompressStream(stream));
        }
    }

    private void processArray(COSArray array, Progress progress) {
        // Process all array elements
        for (int i = 0; i < array.size(); i++) {
            processObject(array.get(i), progress);
        }
    }

    private long decompressStream(COSStream stream) {
        try {
            log.debug("Processing stream: {}", stream);

            // Only remove filter information if it exists
            if (stream.containsKey(COSName.FILTER)
                    || stream.containsKey(COSName.DECODE_PARMS)
                    || stream.containsKey(COSName.D)) {

                // Read the decompressed content first
                byte[] decompressedBytes;
                try (COSInputStream is = stream.createInputStream()) {
                    decompressedBytes = IOUtils.toByteArray(is);
                }

                // Now remove filter information
                stream.removeItem(COSName.FILTER);
                stream.removeItem(COSName.DECODE_PARMS);
                stream.removeItem(COSName.D);

                // Write the raw content back
                try (OutputStream out = stream.createRawOutputStream()) {
                    out.write(decompressedBytes);
                }

                // Set the Length to reflect the new stream size
                stream.setInt(COSName.LENGTH, decompressedBytes.length);
                return decompressedBytes.length;
            }
        } catch (IOException e) {
            ExceptionUtils.logException("stream decompression", e);
            // Continue processing other streams even if this one fails
        }
        return 0;
    }

    private static final class Progress {
        private final Set<COSBase> processed = new HashSet<>();
        private long bytes;

        private void addBytes(long added) {
            bytes += added;
            if (bytes > MAX_OUTPUT_BYTES) {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.decompressedPdfTooLarge",
                        "This PDF would be larger than {0} GB when decompressed",
                        MAX_OUTPUT_BYTES / 1_000_000_000L);
            }
        }
    }
}
