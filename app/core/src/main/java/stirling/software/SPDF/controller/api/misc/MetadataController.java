package stirling.software.SPDF.controller.api.misc;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Calendar;
import java.util.Locale;
import java.util.Map;
import java.util.Map.Entry;
import java.util.Set;
import java.util.function.Consumer;

import javax.xml.parsers.DocumentBuilderFactory;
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
import org.apache.xmpbox.xml.XmpSerializer;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NamedNodeMap;
import org.w3c.dom.NodeList;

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
            // The XMP packet mirrors what the request asked for, so it must see the
            // request values rather than the Info fallbacks filled in below.
            String requestTitle = title;
            String requestAuthor = author;
            String requestSubject = subject;
            String requestKeywords = keywords;
            String requestProducer = producer;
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
            syncXmpMetadata(
                    document,
                    keepOmitted,
                    requestTitle,
                    requestAuthor,
                    requestSubject,
                    requestKeywords,
                    requestProducer,
                    requestCreationDate,
                    requestModificationDate);
            return WebResponseUtils.pdfDocToWebResponse(
                    document,
                    GeneralUtils.removeExtension(
                                    Filenames.toSimpleFileName(pdfFile.getOriginalFilename()))
                            + ".pdf",
                    tempFileManager);
        }
    }

    private static final String XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

    private static final String XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

    private static final Set<String> MANAGED_XMP_NAMESPACES =
            Set.of(
                    "http://purl.org/dc/elements/1.1/",
                    "http://ns.adobe.com/pdf/1.3/",
                    "http://ns.adobe.com/xap/1.0/",
                    "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
                    "adobe:ns:meta/");

    /**
     * Mirrors the values the request set into the document's own XMP packet, so readers that prefer
     * XMP stop showing the values the request replaced. A packet that uses a schema this code does
     * not write, or that would not survive the round trip, is left untouched; the Info dictionary
     * is updated either way.
     */
    private void syncXmpMetadata(
            PDDocument document,
            boolean keepOmitted,
            String title,
            String author,
            String subject,
            String keywords,
            String producer,
            String creationDate,
            String modificationDate)
            throws IOException {
        PDMetadata pdMetadata = document.getDocumentCatalog().getMetadata();
        if (pdMetadata == null || hasUnmanagedXmp(pdMetadata)) {
            return;
        }
        XMPMetadata xmp;
        try {
            xmp = XmpUtils.parse(pdMetadata, false);
        } catch (Exception e) {
            log.debug("Leaving unparseable XMP packet untouched: {}", e.getMessage());
            return;
        }

        DublinCoreSchema dc = xmp.getDublinCoreSchema();
        if (dc == null && (title != null || author != null || subject != null)) {
            dc = xmp.createAndAddDublinCoreSchema();
        }
        if (dc != null) {
            // Replace each property rather than editing it, so stale language alternatives and
            // extra creators do not survive.
            syncText(dc, DublinCoreSchema.TITLE, title, keepOmitted, dc::setTitle);
            syncText(dc, DublinCoreSchema.CREATOR, author, keepOmitted, dc::addCreator);
            syncText(dc, DublinCoreSchema.DESCRIPTION, subject, keepOmitted, dc::setDescription);
        }

        AdobePDFSchema pdf = xmp.getAdobePDFSchema();
        if (pdf == null && (keywords != null || producer != null)) {
            pdf = xmp.createAndAddAdobePDFSchema();
        }
        if (pdf != null) {
            syncText(pdf, AdobePDFSchema.KEYWORDS, keywords, keepOmitted, pdf::setKeywords);
            syncText(pdf, AdobePDFSchema.PRODUCER, producer, keepOmitted, pdf::setProducer);
        }

        Calendar created = PdfMetadataService.parseToCalendar(creationDate);
        Calendar modified = PdfMetadataService.parseToCalendar(modificationDate);
        XMPBasicSchema basic = xmp.getXMPBasicSchema();
        if (basic == null && (created != null || modified != null)) {
            basic = xmp.createAndAddXMPBasicSchema();
        }
        if (basic != null) {
            // A date the request supplied but that cannot be parsed clears the Info entry, so the
            // XMP one goes with it.
            syncDate(
                    basic,
                    XMPBasicSchema.CREATEDATE,
                    created,
                    keepOmitted,
                    creationDate,
                    basic::setCreateDate);
            syncDate(
                    basic,
                    XMPBasicSchema.MODIFYDATE,
                    modified,
                    keepOmitted,
                    modificationDate,
                    basic::setModifyDate);
        }

        ByteArrayOutputStream serialized = new ByteArrayOutputStream();
        try {
            new XmpSerializer().serialize(xmp, serialized, true);
        } catch (TransformerException e) {
            throw new IOException("Could not serialise the document's XMP metadata", e);
        }
        byte[] packet = serialized.toByteArray();
        // xmpbox writes some values a caller can supply, such as control characters, as character
        // references XML does not allow. Store nothing rather than a packet no reader can parse.
        if (parseXmp(packet) == null) {
            log.debug("Leaving XMP packet untouched: the rewritten packet is not well formed");
            return;
        }
        pdMetadata.importXMPMetadata(packet);
    }

    /** Reports whether the packet is unreadable or carries a schema this code does not write. */
    private static boolean hasUnmanagedXmp(PDMetadata pdMetadata) {
        try (InputStream in = pdMetadata.createInputStream()) {
            byte[] packet = in.readNBytes(XmpUtils.MAX_XMP_BYTES + 1);
            if (packet.length > XmpUtils.MAX_XMP_BYTES) {
                return true;
            }
            Document document = parseXmp(packet);
            if (document == null) {
                return true;
            }
            NodeList elements = document.getElementsByTagName("*");
            for (int i = 0; i < elements.getLength(); i++) {
                Element element = (Element) elements.item(i);
                if (isUnmanaged(element.getNamespaceURI())) {
                    return true;
                }
                NamedNodeMap attributes = element.getAttributes();
                for (int j = 0; j < attributes.getLength(); j++) {
                    String namespace = attributes.item(j).getNamespaceURI();
                    if (namespace != null
                            && !XML_NAMESPACE.equals(namespace)
                            && !XMLNS_NAMESPACE.equals(namespace)
                            && isUnmanaged(namespace)) {
                        return true;
                    }
                }
            }
            return false;
        } catch (IOException e) {
            return true;
        }
    }

    private static Document parseXmp(byte[] packet) {
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            return factory.newDocumentBuilder().parse(new ByteArrayInputStream(packet));
        } catch (Exception e) {
            log.debug("Leaving XMP packet that cannot be read untouched: {}", e.getMessage());
            return null;
        }
    }

    private static boolean isUnmanaged(String namespace) {
        return namespace != null && !MANAGED_XMP_NAMESPACES.contains(namespace);
    }

    /** Replaces a text property, or removes it when the request leaves it out. */
    private static void syncText(
            XMPSchema schema,
            String name,
            String value,
            boolean keepOmitted,
            Consumer<String> setter) {
        if (value != null) {
            removeXmpProperty(schema, name);
            setter.accept(value);
        } else if (!keepOmitted) {
            removeXmpProperty(schema, name);
        }
    }

    /** Sets a date property, or removes it when the request supplied no usable date. */
    private static void syncDate(
            XMPSchema schema,
            String name,
            Calendar value,
            boolean keepOmitted,
            String requested,
            Consumer<Calendar> setter) {
        if (value != null) {
            setter.accept(value);
        } else if (!keepOmitted || requested != null) {
            removeXmpProperty(schema, name);
        }
    }

    private static void removeXmpProperty(XMPSchema schema, String name) {
        AbstractField property = schema.getProperty(name);
        if (property == null) {
            property = schema.getProperty(schema.getPrefix() + ":" + name);
        }
        if (property != null) {
            schema.removeProperty(property);
        }
    }
}
