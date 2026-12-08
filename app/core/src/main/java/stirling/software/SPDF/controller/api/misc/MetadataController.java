package stirling.software.SPDF.controller.api.misc;

import java.io.IOException;
import java.util.Locale;
import java.util.Map;
import java.util.Map.Entry;
import java.util.Set;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import io.github.pixee.security.Filenames;

import jakarta.ws.rs.BeanParam;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.misc.MetadataRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.io.Resource;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.web.FormFields;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.ResponseEntity;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/misc")
@Tag(
        name = "Misc",
        description =
                """
                Tools that don't fit neatly elsewhere: OCR, compress, repair, flatten, extract images, update metadata, add stamps/page numbers/images, and more.
                These endpoints help fix problem PDFs and prepare them for sharing, storage, or further processing.

                Typical uses:
                • Repair a damaged PDF or remove blank pages
                • Run OCR on scanned PDFs so they become searchable
                • Compress large PDFs for email or web download
                • Extract embedded images or scans
                • Add page numbers, stamps, or overlay an image (e.g. logo, seal)
                • Update PDF metadata (title, author, etc.)
                """)
@Slf4j
@RequiredArgsConstructor
public class MetadataController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final TempFileManager tempFileManager;

    private String checkUndefined(String entry) {
        // Check if the string is "undefined"
        if ("undefined".equals(entry)) {
            // Return null if it is
            return null;
        }
        // Return the original string if it's not "undefined"
        return entry;
    }

    private static final Set<String> STANDARD_METADATA_KEYS =
            Set.of(
                    "author",
                    "creationdate",
                    "creator",
                    "keywords",
                    "moddate",
                    "modificationdate",
                    "producer",
                    "subject",
                    "title",
                    "trapped");

    private static boolean isStandardMetadataKey(String key) {
        return key != null && STANDARD_METADATA_KEYS.contains(key.toLowerCase(Locale.ROOT));
    }

    @POST
    @Path("/update-metadata")
    @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
    @AutoJobPostMapping(resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Update a PDF's metadata",
            description =
                    "Standard fields left out are cleared unless keepOmitted=true, so"
                            + " otherwise send the current values of the others too (see"
                            + " get-info-on-pdf). Dates use yyyy/MM/dd HH:mm:ss. deleteAll=true"
                            + " removes all metadata.")
    public ResponseEntity<Resource> metadata(@BeanParam MetadataRequest request)
            throws IOException {

        // Extract PDF file from the request object
        MultipartFile pdfFile = request.getFileInput();

        // Extract metadata information
        boolean deleteAll = Boolean.TRUE.equals(request.getDeleteAll());
        boolean keepOmitted = !deleteAll && Boolean.TRUE.equals(request.getKeepOmitted());
        String author = request.getAuthor();
        String creationDate = request.getCreationDate();
        String creator = request.getCreator();
        String keywords = request.getKeywords();
        String modificationDate = request.getModificationDate();
        String producer = request.getProducer();
        String subject = request.getSubject();
        String title = request.getTitle();
        String trapped = request.getTrapped();

        // Extract additional custom parameters
        if (request.getAllRequestParams() == null) {
            request.setAllRequestParams(FormFields.map("allRequestParams"));
        }
        Map<String, String> allRequestParams = request.getAllRequestParams();
        if (allRequestParams == null) {
            allRequestParams = new java.util.HashMap<String, String>();
        }
        // Load the PDF file into a PDDocument with proper resource management
        try (PDDocument document = pdfDocumentFactory.load(pdfFile, true)) {

            // Get the document information from the PDF
            PDDocumentInformation info = document.getDocumentInformation();

            // Check if each metadata value is "undefined" and set it to null if it is
            author = checkUndefined(author);
            creationDate = checkUndefined(creationDate);
            creator = checkUndefined(creator);
            keywords = checkUndefined(keywords);
            modificationDate = checkUndefined(modificationDate);
            producer = checkUndefined(producer);
            subject = checkUndefined(subject);
            title = checkUndefined(title);
            trapped = checkUndefined(trapped);
            if (keepOmitted) {
                author = author != null ? author : info.getAuthor();
                creator = creator != null ? creator : info.getCreator();
                keywords = keywords != null ? keywords : info.getKeywords();
                producer = producer != null ? producer : info.getProducer();
                subject = subject != null ? subject : info.getSubject();
                title = title != null ? title : info.getTitle();
            }

            // If the "deleteAll" flag is set, remove all metadata from the document
            // information
            if (deleteAll) {
                for (String key : info.getMetadataKeys()) {
                    info.setCustomMetadataValue(key, null);
                }
                // Remove metadata from the PDF history
                document.getDocumentCatalog()
                        .getCOSObject()
                        .removeItem(COSName.getPDFName("Metadata"));
                document.getDocumentCatalog()
                        .getCOSObject()
                        .removeItem(COSName.getPDFName("PieceInfo"));
                author = null;
                creationDate = null;
                creator = null;
                keywords = null;
                modificationDate = null;
                producer = null;
                subject = null;
                title = null;
                trapped = null;
            } else {
                // Iterate through the request parameters and set the metadata values
                for (Entry<String, String> entry : allRequestParams.entrySet()) {
                    String key = entry.getKey();
                    // Check if the key is a standard metadata key
                    if (!isStandardMetadataKey(key)
                            && !key.contains("customKey")
                            && !key.contains("customValue")) {
                        info.setCustomMetadataValue(key, entry.getValue());
                    } else if (key.contains("customKey")) {
                        try {
                            int number =
                                    Integer.parseInt(
                                            RegexPatternUtils.getInstance()
                                                    .getNumericExtractionPattern()
                                                    .matcher(key)
                                                    .replaceAll(""));
                            String customKey = entry.getValue();
                            if (isStandardMetadataKey(customKey)) {
                                log.warn("Skipping custom key '{}': reserved name", customKey);
                                continue;
                            }
                            String customValue = allRequestParams.get("customValue" + number);
                            info.setCustomMetadataValue(customKey, customValue);
                        } catch (NumberFormatException e) {
                            // Skip invalid custom key entries that don't have valid numeric
                            // suffixes
                            log.warn("Skipping invalid custom key '{}': {}", key, e.getMessage());
                        }
                    }
                }
            }
            if (!keepOmitted || creationDate != null) {
                info.setCreationDate(PdfMetadataService.parseToCalendar(creationDate));
            }
            if (!keepOmitted || modificationDate != null) {
                info.setModificationDate(PdfMetadataService.parseToCalendar(modificationDate));
            }
            info.setCreator(creator);
            info.setKeywords(keywords);
            info.setAuthor(author);
            info.setProducer(producer);
            info.setSubject(subject);
            info.setTitle(title);
            if (!keepOmitted || trapped != null) {
                info.setTrapped(trapped);
            }

            document.setDocumentInformation(info);
            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    GeneralUtils.removeExtension(
                                    Filenames.toSimpleFileName(pdfFile.getOriginalFilename()))
                            + ".pdf",
                    tempFileManager);
        }
    }
}
