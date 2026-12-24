package stirling.software.SPDF.controller.api.misc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Calendar;
import java.util.Locale;
import java.util.Map;
import java.util.Map.Entry;
import java.util.Set;
import java.util.function.Consumer;

import javax.xml.transform.TransformerException;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.apache.xmpbox.XMPMetadata;
import org.apache.xmpbox.schema.AdobePDFSchema;
import org.apache.xmpbox.schema.DublinCoreSchema;
import org.apache.xmpbox.schema.XMPBasicSchema;
import org.apache.xmpbox.schema.XMPSchema;
import org.apache.xmpbox.type.AbstractField;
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
import stirling.software.common.util.XmpUtils;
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

    /** The values the request set, before the keepOmitted fallbacks fill in the Info values. */
    private record RequestValues(
            String title,
            String author,
            String subject,
            String keywords,
            String producer,
            String creator,
            String creationDate,
            String modificationDate) {}

    /**
     * Mirrors the values the request set into the existing XMP packet, so readers that show XMP do
     * not keep the old title or author. Fields the request leaves out are cleared, unless
     * keepOmitted asks for them to stay. Documents without an XMP stream are left untouched, and a
     * packet this code cannot read with strict parsing is left as it is: rewriting a structure it
     * does not model could damage the rest of the packet.
     */
    private void syncXmpWithInformation(
            PDDocument document, boolean keepOmitted, RequestValues request) {
        PDMetadata metadata = document.getDocumentCatalog().getMetadata();
        if (metadata == null) {
            return;
        }
        XMPMetadata xmp;
        try {
            xmp = XmpUtils.parse(metadata, true);
        } catch (IOException | XmpParsingException e) {
            log.debug("Leaving the existing XMP packet unchanged: {}", e.getMessage());
            return;
        }

        DublinCoreSchema dc = xmp.getDublinCoreSchema();
        if (dc == null) {
            dc = xmp.createAndAddDublinCoreSchema();
        }
        if (request.title() != null || !keepOmitted) {
            setOrClearText(dc, DublinCoreSchema.TITLE, request.title(), dc::setTitle);
        }
        if (request.author() != null || !keepOmitted) {
            // Replace the property itself: a packet can carry the creator as a plain text
            // property, which no creator list can be read from, and an entry left behind would
            // keep showing.
            removeProperty(dc, DublinCoreSchema.CREATOR);
            if (request.author() != null && !request.author().isEmpty()) {
                dc.addCreator(request.author());
            }
        }
        if (request.subject() != null || !keepOmitted) {
            setOrClearText(dc, DublinCoreSchema.DESCRIPTION, request.subject(), dc::setDescription);
        }

        AdobePDFSchema pdf = xmp.getAdobePDFSchema();
        if (pdf == null) {
            pdf = xmp.createAndAddAdobePDFSchema();
        }
        if (request.keywords() != null || !keepOmitted) {
            setOrClearText(pdf, AdobePDFSchema.KEYWORDS, request.keywords(), pdf::setKeywords);
        }
        if (request.producer() != null || !keepOmitted) {
            setOrClearText(pdf, AdobePDFSchema.PRODUCER, request.producer(), pdf::setProducer);
        }

        XMPBasicSchema basic = xmp.getXMPBasicSchema();
        if (basic == null) {
            basic = xmp.createAndAddXMPBasicSchema();
        }
        if (request.creator() != null || !keepOmitted) {
            setOrClearText(
                    basic, XMPBasicSchema.CREATORTOOL, request.creator(), basic::setCreatorTool);
        }
        setOrClearDate(
                basic,
                XMPBasicSchema.CREATEDATE,
                request.creationDate(),
                keepOmitted,
                basic::setCreateDate);
        setOrClearDate(
                basic,
                XMPBasicSchema.MODIFYDATE,
                request.modificationDate(),
                keepOmitted,
                basic::setModifyDate);

        byte[] original;
        try (InputStream in = metadata.createInputStream()) {
            original = in.readAllBytes();
        } catch (IOException e) {
            log.debug("Leaving the existing XMP packet unchanged: {}", e.getMessage());
            return;
        }
        byte[] packet;
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            new XmpSerializer().serialize(xmp, out, true);
            packet = out.toByteArray();
        } catch (IOException | TransformerException e) {
            log.debug("Leaving the existing XMP packet unchanged: {}", e.getMessage());
            return;
        }
        try {
            metadata.importXMPMetadata(packet);
        } catch (IOException e) {
            // The import replaces the packet's stream, so put back the one read above.
            log.debug("Could not write the XMP packet back: {}", e.getMessage());
            restorePacket(metadata, original);
        }
    }

    /** Puts back the packet the document had when a rewrite could not be stored. */
    private static void restorePacket(PDMetadata metadata, byte[] original) {
        try {
            metadata.importXMPMetadata(original);
        } catch (IOException e) {
            log.debug("Could not restore the previous XMP packet: {}", e.getMessage());
        }
    }

    /**
     * Writes a text property, or leaves it out when the request emptied the field. The whole
     * property is replaced first: writing the x-default value alone would keep a language
     * alternative that a reader could still show.
     */
    private static void setOrClearText(
            XMPSchema schema, String name, String value, Consumer<String> setter) {
        removeProperty(schema, name);
        if (value != null && !value.isEmpty()) {
            setter.accept(value);
        }
    }

    /** Sets a date property the request supplied, or removes one the request left out. */
    private static void setOrClearDate(
            XMPSchema schema,
            String name,
            String requested,
            boolean keepOmitted,
            Consumer<Calendar> setter) {
        if (requested == null) {
            if (!keepOmitted) {
                removeProperty(schema, name);
            }
            return;
        }
        Calendar value = PdfMetadataService.parseToCalendar(requested);
        if (value != null) {
            setter.accept(value);
        } else {
            // The request supplied a date the Info dictionary could not take either.
            removeProperty(schema, name);
        }
    }

    private static void removeProperty(XMPSchema schema, String name) {
        AbstractField property = schema.getProperty(name);
        if (property == null) {
            property = schema.getProperty(schema.getPrefix() + ":" + name);
        }
        if (property != null) {
            schema.removeProperty(property);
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
            // The XMP packet mirrors what the request asked for, so the sync below sees these
            // values: after the keepOmitted fallbacks an omitted field would look supplied.
            String requestTitle = title;
            String requestAuthor = author;
            String requestSubject = subject;
            String requestKeywords = keywords;
            String requestProducer = producer;
            String requestCreator = creator;
            String requestCreationDate = creationDate;
            String requestModificationDate = modificationDate;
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
            syncXmpWithInformation(
                    document,
                    keepOmitted,
                    new RequestValues(
                            requestTitle,
                            requestAuthor,
                            requestSubject,
                            requestKeywords,
                            requestProducer,
                            requestCreator,
                            requestCreationDate,
                            requestModificationDate));
            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    GeneralUtils.removeExtension(
                                    Filenames.toSimpleFileName(pdfFile.getOriginalFilename()))
                            + ".pdf",
                    tempFileManager);
        }
    }
}
