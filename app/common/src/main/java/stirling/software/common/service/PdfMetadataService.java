package stirling.software.common.service;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.PdfMetadata;

@Service
public class PdfMetadataService {

    /** ({@code {labels}}). Written by the classify-and-label tool. */
    public static final String CLASSIFICATION_KEY = "StirlingPDFClassification";

    private static final Set<String> STANDARD_INFO_KEYS =
            Set.of(
                    "Title",
                    "Author",
                    "Subject",
                    "Keywords",
                    "Creator",
                    "Producer",
                    "CreationDate",
                    "ModDate",
                    "Trapped");

    private static final Set<String> PDFX_DECLARATION_KEYS =
            Set.of("GTS_PDFXVersion", "GTS_PDFXConformance");

    private final ApplicationProperties applicationProperties;
    private final String stirlingPDFLabel;
    private final UserServiceInterface userService;
    private final boolean runningProOrHigher;

    @Autowired(required = false)
    private LicenseServiceInterface licenseService;

    public PdfMetadataService(
            ApplicationProperties applicationProperties,
            @Qualifier("StirlingPDFLabel") String stirlingPDFLabel,
            @Qualifier("runningProOrHigher") boolean runningProOrHigher,
            @Autowired(required = false) UserServiceInterface userService) {
        this.applicationProperties = applicationProperties;
        this.stirlingPDFLabel = stirlingPDFLabel;
        this.userService = userService;
        this.runningProOrHigher = runningProOrHigher;
    }

    /**
     * Converts ZonedDateTime to Calendar for PDFBox compatibility.
     *
     * @param zonedDateTime the ZonedDateTime to convert
     * @return Calendar instance or null if input is null
     */
    public static Calendar toCalendar(ZonedDateTime zonedDateTime) {
        if (zonedDateTime == null) {
            return null;
        }
        Calendar calendar = Calendar.getInstance();
        calendar.setTimeInMillis(zonedDateTime.toInstant().toEpochMilli());
        return calendar;
    }

    public void setDefaultMetadata(PDDocument pdf) {
        PdfMetadata metadata = extractMetadataFromPdf(pdf);
        setMetadataToPdf(pdf, metadata);
    }

    public void setMetadataToPdf(PDDocument pdf, PdfMetadata pdfMetadata) {
        setMetadataToPdf(pdf, pdfMetadata, false);
    }

    public void setMetadataToPdf(PDDocument pdf, PdfMetadata pdfMetadata, boolean newlyCreated) {
        if (newlyCreated || pdfMetadata.getCreationDate() == null) {
            setNewDocumentMetadata(pdf, pdfMetadata);
        }
        setCommonMetadata(pdf, pdfMetadata);
    }

    /**
     * Parses a date string and converts it to Calendar for PDFBox compatibility.
     *
     * @param dateString the date string in "yyyy/MM/dd HH:mm:ss" format
     * @return Calendar instance or null if parsing fails or input is empty
     */
    public static Calendar parseToCalendar(String dateString) {
        if (dateString == null || dateString.trim().isEmpty()) {
            return null;
        }
        try {
            DateTimeFormatter formatter = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm:ss");
            ZonedDateTime zonedDateTime =
                    LocalDateTime.parse(dateString, formatter).atZone(ZoneId.systemDefault());
            return toCalendar(zonedDateTime);
        } catch (Exception e) {
            return null;
        }
    }

    public PdfMetadata extractMetadataFromPdf(PDDocument pdf) {
        Calendar creationCal = pdf.getDocumentInformation().getCreationDate();
        Calendar modificationCal = pdf.getDocumentInformation().getModificationDate();

        ZonedDateTime creationDate =
                creationCal != null
                        ? ZonedDateTime.ofInstant(creationCal.toInstant(), ZoneId.systemDefault())
                        : null;
        ZonedDateTime modificationDate =
                modificationCal != null
                        ? ZonedDateTime.ofInstant(
                                modificationCal.toInstant(), ZoneId.systemDefault())
                        : null;

        return PdfMetadata.builder()
                .author(pdf.getDocumentInformation().getAuthor())
                .producer(pdf.getDocumentInformation().getProducer())
                .title(pdf.getDocumentInformation().getTitle())
                .creator(pdf.getDocumentInformation().getCreator())
                .subject(pdf.getDocumentInformation().getSubject())
                .keywords(pdf.getDocumentInformation().getKeywords())
                .creationDate(creationDate)
                .modificationDate(modificationDate)
                .build();
    }

    private boolean hasPaidPlan() {
        return licenseService == null ? runningProOrHigher : licenseService.isRunningProOrHigher();
    }

    private void setNewDocumentMetadata(PDDocument pdf, PdfMetadata pdfMetadata) {

        String creator = stirlingPDFLabel;

        if (applicationProperties
                        .getPremium()
                        .getProFeatures()
                        .getCustomMetadata()
                        .isAutoUpdateMetadata()
                && hasPaidPlan()) {

            creator =
                    applicationProperties
                            .getPremium()
                            .getProFeatures()
                            .getCustomMetadata()
                            .getCreator();
            pdf.getDocumentInformation().setProducer(stirlingPDFLabel);
        }

        pdf.getDocumentInformation().setCreator(creator);

        // Use existing creation date if available, otherwise create new one
        Calendar creationCal =
                pdfMetadata.getCreationDate() != null
                        ? toCalendar(pdfMetadata.getCreationDate())
                        : Calendar.getInstance();
        pdf.getDocumentInformation().setCreationDate(creationCal);
    }

    private void setCommonMetadata(PDDocument pdf, PdfMetadata pdfMetadata) {
        String title = pdfMetadata.getTitle();
        pdf.getDocumentInformation().setTitle(title);
        pdf.getDocumentInformation().setProducer(stirlingPDFLabel);
        pdf.getDocumentInformation().setSubject(pdfMetadata.getSubject());
        pdf.getDocumentInformation().setKeywords(pdfMetadata.getKeywords());

        // Convert ZonedDateTime to Calendar for PDFBox compatibility
        Calendar modificationCal =
                pdfMetadata.getModificationDate() != null
                        ? toCalendar(pdfMetadata.getModificationDate())
                        : Calendar.getInstance();
        pdf.getDocumentInformation().setModificationDate(modificationCal);

        String author = pdfMetadata.getAuthor();
        if (applicationProperties
                        .getPremium()
                        .getProFeatures()
                        .getCustomMetadata()
                        .isAutoUpdateMetadata()
                && hasPaidPlan()) {
            author =
                    applicationProperties
                            .getPremium()
                            .getProFeatures()
                            .getCustomMetadata()
                            .getAuthor();

            if (userService != null) {
                String username = userService.getCurrentUsername();
                if (username != null) {
                    author = author.replace("username", username);
                }
            }
        }
        pdf.getDocumentInformation().setAuthor(author);
    }

    /**
     * Write the document classifier's JSON result into the custom Info-dictionary field {@link
     * #CLASSIFICATION_KEY}, leaving all other metadata untouched.
     */
    public void setClassificationMetadata(PDDocument pdf, String classificationJson) {
        PDDocumentInformation info = pdf.getDocumentInformation();
        info.setCustomMetadataValue(CLASSIFICATION_KEY, classificationJson);
        pdf.setDocumentInformation(info);
    }

    public static Map<String, String> readCustomInfo(PDDocument pdf) {
        Map<String, String> entries = new LinkedHashMap<>();
        PDDocumentInformation info = pdf.getDocumentInformation();
        for (String key : info.getMetadataKeys()) {
            if (STANDARD_INFO_KEYS.contains(key) || PDFX_DECLARATION_KEYS.contains(key)) {
                continue;
            }
            String value = info.getCustomMetadataValue(key);
            if (value != null) {
                entries.put(key, value);
            }
        }
        return entries;
    }

    public static void writeCustomInfo(PDDocument pdf, Map<String, String> entries) {
        if (entries.isEmpty()) {
            return;
        }
        PDDocumentInformation info = pdf.getDocumentInformation();
        entries.forEach(info::setCustomMetadataValue);
        pdf.setDocumentInformation(info);
    }

    public static void replaceCustomInfo(PDDocument pdf, Map<String, String> entries) {
        PDDocumentInformation info = pdf.getDocumentInformation();
        for (String key : readCustomInfo(pdf).keySet()) {
            if (!entries.containsKey(key)) {
                info.getCOSObject().removeItem(COSName.getPDFName(key));
            }
        }
        entries.forEach(info::setCustomMetadataValue);
        pdf.setDocumentInformation(info);
    }

    public static Map<String, String> agreedCustomInfo(List<Map<String, String>> sources) {
        Map<String, String> agreed = null;
        for (Map<String, String> source : sources) {
            if (source.isEmpty()) {
                continue;
            }
            if (agreed == null) {
                agreed = new LinkedHashMap<>(source);
            } else {
                agreed.entrySet()
                        .removeIf(entry -> !entry.getValue().equals(source.get(entry.getKey())));
            }
        }
        return agreed == null ? Map.of() : agreed;
    }

    public static void copyCustomInfo(PDDocument source, PDDocument target) {
        writeCustomInfo(target, readCustomInfo(source));
    }
}
