package stirling.software.SPDF.controller.api.misc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Map.Entry;
import java.util.Set;

import javax.xml.transform.TransformerException;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.apache.xmpbox.XMPMetadata;
import org.apache.xmpbox.schema.AdobePDFSchema;
import org.apache.xmpbox.schema.DublinCoreSchema;
import org.apache.xmpbox.schema.XMPBasicSchema;
import org.apache.xmpbox.xml.DomXmpParser;
import org.apache.xmpbox.xml.XmpParsingException;
import org.apache.xmpbox.xml.XmpSerializer;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.misc.MetadataRequest;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.MiscApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfMetadataService;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.RegexPatternUtils;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;
import stirling.software.common.util.propertyeditor.StringToMapPropertyEditor;

@MiscApi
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

    @InitBinder
    public void initBinder(WebDataBinder binder) {
        binder.registerCustomEditor(Map.class, "allRequestParams", new StringToMapPropertyEditor());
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

    /**
     * Copies the document information into the existing XMP packet, so readers that show XMP do not
     * keep the old title or author. Documents without an XMP stream are left untouched, and an XMP
     * packet that cannot be parsed is left as it is instead of failing the request.
     */
    private void syncXmpWithInformation(
            PDDocument document, PDDocumentInformation info, boolean keepOmitted) {
        PDMetadata metadata = document.getDocumentCatalog().getMetadata();
        if (metadata == null) {
            return;
        }
        XMPMetadata xmp;
        try (InputStream in = metadata.createInputStream()) {
            xmp = new DomXmpParser().parse(in);
        } catch (IOException | XmpParsingException e) {
            log.debug("Leaving the existing XMP packet unchanged: {}", e.getMessage());
            return;
        }

        DublinCoreSchema dc = xmp.getDublinCoreSchema();
        if (dc == null) {
            dc = xmp.createAndAddDublinCoreSchema();
        }
        if (!keepOmitted || info.getTitle() != null) {
            dc.setTitle(info.getTitle() == null ? "" : info.getTitle());
        }
        // getCreators() is null when dc:creator is absent, so copy defensively.
        List<String> creators = dc.getCreators();
        if (!keepOmitted || info.getAuthor() != null) {
            if (creators != null) {
                for (String existing : List.copyOf(creators)) {
                    dc.removeCreator(existing);
                }
            }
            if (info.getAuthor() != null) {
                dc.addCreator(info.getAuthor());
            }
        }
        if (!keepOmitted || info.getSubject() != null) {
            dc.setDescription(info.getSubject() == null ? "" : info.getSubject());
        }

        AdobePDFSchema pdf = xmp.getAdobePDFSchema();
        if (pdf == null) {
            pdf = xmp.createAndAddAdobePDFSchema();
        }
        if (!keepOmitted || info.getKeywords() != null) {
            pdf.setKeywords(info.getKeywords() == null ? "" : info.getKeywords());
        }
        if (!keepOmitted || info.getProducer() != null) {
            pdf.setProducer(info.getProducer() == null ? "" : info.getProducer());
        }

        XMPBasicSchema basic = xmp.getXMPBasicSchema();
        if (basic == null) {
            basic = xmp.createAndAddXMPBasicSchema();
        }
        if (info.getCreationDate() != null) {
            basic.setCreateDate(info.getCreationDate());
        }
        if (info.getModificationDate() != null) {
            basic.setModifyDate(info.getModificationDate());
        }

        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            new XmpSerializer().serialize(xmp, out, true);
            metadata.importXMPMetadata(out.toByteArray());
        } catch (IOException | TransformerException e) {
            log.debug("Could not write the XMP packet back: {}", e.getMessage());
        }
    }

    @AutoJobPostMapping(
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            value = "/update-metadata",
            resourceWeight = ResourceWeight.SMALL_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary = "Update a PDF's metadata",
            description =
                    "Standard fields left out are cleared unless keepOmitted=true, so"
                            + " otherwise send the current values of the others too (see"
                            + " get-info-on-pdf). Dates use yyyy/MM/dd HH:mm:ss. deleteAll=true"
                            + " removes all metadata.")
    public ResponseEntity<Resource> metadata(@ModelAttribute MetadataRequest request)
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
            syncXmpWithInformation(document, info, keepOmitted);
            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    GeneralUtils.removeExtension(
                                    Filenames.toSimpleFileName(pdfFile.getOriginalFilename()))
                            + ".pdf",
                    tempFileManager);
        }
    }
}
