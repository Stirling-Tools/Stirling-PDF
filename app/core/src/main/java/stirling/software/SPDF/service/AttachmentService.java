package stirling.software.SPDF.service;

import static stirling.software.common.util.AttachmentUtils.setCatalogViewerPreferences;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.GregorianCalendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.apache.commons.lang3.StringUtils;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentCatalog;
import org.apache.pdfbox.pdmodel.PDDocumentNameDictionary;
import org.apache.pdfbox.pdmodel.PDEmbeddedFilesNameTreeNode;
import org.apache.pdfbox.pdmodel.PageMode;
import org.apache.pdfbox.pdmodel.common.PDNameTreeNode;
import org.apache.pdfbox.pdmodel.common.filespecification.PDComplexFileSpecification;
import org.apache.pdfbox.pdmodel.common.filespecification.PDEmbeddedFile;
import org.apache.pdfbox.pdmodel.common.filespecification.PDFileSpecification;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import io.github.pixee.security.Filenames;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.misc.AttachmentInfo;
import stirling.software.common.util.ExceptionUtils;

@Slf4j
@Service
public class AttachmentService implements AttachmentServiceInterface {

    private static final long DEFAULT_MAX_ATTACHMENT_SIZE_BYTES = 50L * 1024 * 1024; // 50 MB
    private static final long DEFAULT_MAX_TOTAL_ATTACHMENT_SIZE_BYTES =
            200L * 1024 * 1024; // 200 MB

    private final long maxAttachmentSizeBytes;
    private final long maxTotalAttachmentSizeBytes;

    public AttachmentService() {
        this(DEFAULT_MAX_ATTACHMENT_SIZE_BYTES, DEFAULT_MAX_TOTAL_ATTACHMENT_SIZE_BYTES);
    }

    public AttachmentService(long maxAttachmentSizeBytes, long maxTotalAttachmentSizeBytes) {
        this.maxAttachmentSizeBytes = maxAttachmentSizeBytes;
        this.maxTotalAttachmentSizeBytes = maxTotalAttachmentSizeBytes;
    }

    @Override
    public PDDocument addAttachment(PDDocument document, List<MultipartFile> attachments)
            throws IOException {
        PDEmbeddedFilesNameTreeNode embeddedFilesTree = getEmbeddedFilesTree(document);
        Map<String, PDComplexFileSpecification> existingNames;

        try {
            Map<String, PDComplexFileSpecification> names = embeddedFilesTree.getNames();

            if (names == null) {
                log.debug("No existing embedded files found, creating new names map.");
                existingNames = new HashMap<>();
            } else {
                existingNames = new HashMap<>(names);
                log.debug("Embedded files: {}", existingNames.keySet());
            }
        } catch (IOException e) {
            log.error("Could not retrieve existing embedded files", e);
            throw e;
        }

        for (MultipartFile attachment : attachments) {
            String filename = attachment.getOriginalFilename();

            // A batch that cannot read one staged file must fail, not save the
            // rest: callers return this document as the operation result.
            PDEmbeddedFile embeddedFile = new PDEmbeddedFile(document, attachment.getInputStream());
            embeddedFile.setSize((int) attachment.getSize());
            // use java.time.Instant and convert to GregorianCalendar for PDFBox
            Instant now = Instant.now();
            GregorianCalendar nowCal =
                    GregorianCalendar.from(ZonedDateTime.ofInstant(now, ZoneId.systemDefault()));
            embeddedFile.setCreationDate(nowCal);
            embeddedFile.setModDate(nowCal);
            String contentType = attachment.getContentType();
            if (StringUtils.isNotBlank(contentType)) {
                embeddedFile.setSubtype(contentType);
            }

            // Create attachments specification and associate embedded attachment with
            // file
            PDComplexFileSpecification fileSpecification = new PDComplexFileSpecification();
            fileSpecification.setFile(filename);
            fileSpecification.setFileUnicode(filename);
            fileSpecification.setFileDescription("Embedded attachment: " + filename);
            fileSpecification.setEmbeddedFile(embeddedFile);
            fileSpecification.setEmbeddedFileUnicode(embeddedFile);
            fileSpecification.getCOSObject().setName(COSName.AF_RELATIONSHIP, "Unspecified");

            PDComplexFileSpecification replaced = existingNames.put(filename, fileSpecification);
            addToAssociatedFiles(document, fileSpecification, replaced, existingNames);

            log.info("Added attachment: {} ({} bytes)", filename, attachment.getSize());
        }

        embeddedFilesTree.setNames(existingNames);
        setCatalogViewerPreferences(document, PageMode.USE_ATTACHMENTS);

        return document;
    }

    // Names can alias one file spec, so keep it in /AF while any surviving name uses it.
    private static void removeFromAssociatedFiles(
            PDDocument document,
            PDComplexFileSpecification spec,
            Map<String, PDComplexFileSpecification> remaining) {
        COSArray associatedFiles =
                document.getDocumentCatalog().getCOSObject().getCOSArray(COSName.AF);
        if (associatedFiles == null) {
            return;
        }
        for (PDComplexFileSpecification value : remaining.values()) {
            if (value != null && value.getCOSObject() == spec.getCOSObject()) {
                return;
            }
        }
        associatedFiles.removeObject(spec.getCOSObject());
    }

    // PDF 2.0 and PDF/A-3 find attachments through the catalog /AF array.
    private static void addToAssociatedFiles(
            PDDocument document,
            PDComplexFileSpecification added,
            PDComplexFileSpecification replaced,
            Map<String, PDComplexFileSpecification> remaining) {
        if (replaced != null) {
            removeFromAssociatedFiles(document, replaced, remaining);
        }
        COSDictionary catalog = document.getDocumentCatalog().getCOSObject();
        COSArray associatedFiles = catalog.getCOSArray(COSName.AF);
        if (associatedFiles == null) {
            associatedFiles = new COSArray();
            catalog.setItem(COSName.AF, associatedFiles);
        }
        associatedFiles.add(added);
    }

    @Override
    public Optional<byte[]> extractAttachments(PDDocument document) throws IOException {
        PDDocumentCatalog catalog = document.getDocumentCatalog();
        if (catalog == null) {
            return Optional.empty();
        }

        PDDocumentNameDictionary documentNames = catalog.getNames();
        if (documentNames == null) {
            return Optional.empty();
        }

        PDEmbeddedFilesNameTreeNode embeddedFilesTree = documentNames.getEmbeddedFiles();
        if (embeddedFilesTree == null) {
            return Optional.empty();
        }

        Map<String, PDComplexFileSpecification> embeddedFiles = new LinkedHashMap<>();
        collectEmbeddedFiles(embeddedFilesTree, embeddedFiles);

        if (embeddedFiles.isEmpty()) {
            return Optional.empty();
        }

        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
                ZipOutputStream zipOutputStream = new ZipOutputStream(baos)) {
            Set<String> usedNames = new HashSet<>();
            boolean hasExtractedAttachments = false;
            long totalBytesWritten = 0L;

            for (Map.Entry<String, PDComplexFileSpecification> entry : embeddedFiles.entrySet()) {
                PDComplexFileSpecification fileSpecification = entry.getValue();
                PDEmbeddedFile embeddedFile = getEmbeddedFile(fileSpecification);

                if (embeddedFile == null) {
                    log.debug(
                            "Skipping attachment {} because embedded file was null",
                            entry.getKey());
                    continue;
                }

                String filename = determineFilename(entry.getKey(), fileSpecification);
                filename = Filenames.toSimpleFileName(filename);
                String sanitizedFilename = sanitizeFilename(filename);

                Optional<byte[]> attachmentData = readAttachmentData(embeddedFile);
                if (attachmentData.isEmpty()) {
                    log.warn(
                            "Skipping attachment '{}' because it exceeds the size limit of {} bytes",
                            sanitizedFilename,
                            maxAttachmentSizeBytes);
                    continue;
                }

                byte[] data = attachmentData.get();
                if (maxTotalAttachmentSizeBytes > 0
                        && (data.length + totalBytesWritten) > maxTotalAttachmentSizeBytes) {
                    log.warn(
                            "Skipping attachment '{}' because the total size would exceed {} bytes",
                            sanitizedFilename,
                            maxTotalAttachmentSizeBytes);
                    continue;
                }

                String uniqueFilename = ensureUniqueFilename(sanitizedFilename, usedNames);

                ZipEntry zipEntry = new ZipEntry(uniqueFilename);
                if (embeddedFile.getModDate() != null) {
                    zipEntry.setLastModifiedTime(
                            FileTime.from(embeddedFile.getModDate().toInstant()));
                }
                if (embeddedFile.getCreationDate() != null) {
                    zipEntry.setCreationTime(
                            FileTime.from(embeddedFile.getCreationDate().toInstant()));
                }
                zipEntry.setSize(data.length);

                zipOutputStream.putNextEntry(zipEntry);
                zipOutputStream.write(data);
                zipOutputStream.closeEntry();
                hasExtractedAttachments = true;
                totalBytesWritten += data.length;
                log.info("Extracted attachment '{}' ({} bytes)", uniqueFilename, data.length);
            }

            zipOutputStream.finish();

            if (!hasExtractedAttachments) {
                return Optional.empty();
            }

            return Optional.of(baos.toByteArray());
        }
    }

    @Override
    public Optional<byte[]> extractSingleAttachment(PDDocument document, String attachmentName)
            throws IOException {
        PDDocumentCatalog catalog = document.getDocumentCatalog();
        if (catalog == null) {
            return Optional.empty();
        }

        PDDocumentNameDictionary documentNames = catalog.getNames();
        if (documentNames == null) {
            return Optional.empty();
        }

        PDEmbeddedFilesNameTreeNode embeddedFilesTree = documentNames.getEmbeddedFiles();
        if (embeddedFilesTree == null) {
            return Optional.empty();
        }

        Map<String, PDComplexFileSpecification> embeddedFiles = new LinkedHashMap<>();
        collectEmbeddedFiles(embeddedFilesTree, embeddedFiles);

        Optional<Map.Entry<String, PDComplexFileSpecification>> match =
                findAttachmentEntry(embeddedFiles, attachmentName);
        if (match.isPresent()) {
            PDEmbeddedFile embeddedFile = getEmbeddedFile(match.get().getValue());
            if (embeddedFile != null) {
                return readAttachmentData(embeddedFile);
            }
        }
        return Optional.empty();
    }

    @Override
    public List<AttachmentInfo> listAttachments(PDDocument document) throws IOException {
        List<AttachmentInfo> attachments = new ArrayList<>();

        PDDocumentCatalog catalog = document.getDocumentCatalog();
        if (catalog == null) {
            return attachments;
        }

        PDDocumentNameDictionary documentNames = catalog.getNames();
        if (documentNames == null) {
            return attachments;
        }

        PDEmbeddedFilesNameTreeNode embeddedFilesTree = documentNames.getEmbeddedFiles();
        if (embeddedFilesTree == null) {
            return attachments;
        }

        Map<String, PDComplexFileSpecification> embeddedFiles = new LinkedHashMap<>();
        collectEmbeddedFiles(embeddedFilesTree, embeddedFiles);

        for (Map.Entry<String, PDComplexFileSpecification> entry : embeddedFiles.entrySet()) {
            PDComplexFileSpecification fileSpecification = entry.getValue();
            PDEmbeddedFile embeddedFile = getEmbeddedFile(fileSpecification);

            if (embeddedFile != null) {
                String filename = determineFilename(entry.getKey(), fileSpecification);
                String description = fileSpecification.getFileDescription();
                String contentType = embeddedFile.getSubtype();
                Long size = (long) embeddedFile.getSize();

                String creationDate = null;
                if (embeddedFile.getCreationDate() != null) {
                    creationDate = embeddedFile.getCreationDate().getTime().toString();
                }

                String modificationDate = null;
                if (embeddedFile.getModDate() != null) {
                    modificationDate = embeddedFile.getModDate().getTime().toString();
                }

                AttachmentInfo attachmentInfo =
                        new AttachmentInfo(
                                filename,
                                size,
                                contentType,
                                description,
                                creationDate,
                                modificationDate);

                attachments.add(attachmentInfo);
            }
        }

        return attachments;
    }

    @Override
    public PDDocument renameAttachment(PDDocument document, String attachmentName, String newName)
            throws IOException {
        PDEmbeddedFilesNameTreeNode embeddedFilesTree = getEmbeddedFilesTree(document);

        Map<String, PDComplexFileSpecification> allEmbeddedFiles = new LinkedHashMap<>();
        collectEmbeddedFiles(embeddedFilesTree, allEmbeddedFiles);

        Optional<Map.Entry<String, PDComplexFileSpecification>> match =
                findAttachmentEntry(allEmbeddedFiles, attachmentName);
        PDComplexFileSpecification fileToRename = null;
        String keyToRename = null;
        if (match.isPresent()) {
            fileToRename = match.get().getValue();
            keyToRename = match.get().getKey();
        }

        if (fileToRename == null || keyToRename == null) {
            log.warn("Attachment '{}' not found for renaming", attachmentName);
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.attachmentNotFound",
                    "Attachment ''{0}'' not found for renaming",
                    attachmentName);
        }

        fileToRename.setFile(newName);
        fileToRename.setFileUnicode(newName);

        allEmbeddedFiles.remove(keyToRename);
        PDComplexFileSpecification displaced = allEmbeddedFiles.put(newName, fileToRename);
        if (displaced != null && displaced != fileToRename) {
            removeFromAssociatedFiles(document, displaced, allEmbeddedFiles);
        }

        embeddedFilesTree.setKids(null);

        embeddedFilesTree.setNames(allEmbeddedFiles);
        log.info("Renamed attachment from '{}' to '{}'", attachmentName, newName);

        return document;
    }

    @Override
    public PDDocument deleteAttachment(PDDocument document, String attachmentName)
            throws IOException {
        PDEmbeddedFilesNameTreeNode embeddedFilesTree = getEmbeddedFilesTree(document);

        Map<String, PDComplexFileSpecification> allEmbeddedFiles = new LinkedHashMap<>();
        collectEmbeddedFiles(embeddedFilesTree, allEmbeddedFiles);

        Optional<Map.Entry<String, PDComplexFileSpecification>> match =
                findAttachmentEntry(allEmbeddedFiles, attachmentName);
        String keyToRemove = match.map(Map.Entry::getKey).orElse(null);

        if (keyToRemove == null) {
            log.warn("Attachment '{}' not found for deletion", attachmentName);
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.attachmentNotFound",
                    "Attachment ''{0}'' not found for deletion",
                    attachmentName);
        }

        PDComplexFileSpecification removed = allEmbeddedFiles.remove(keyToRemove);
        if (removed != null) {
            removeFromAssociatedFiles(document, removed, allEmbeddedFiles);
        }

        embeddedFilesTree.setKids(null);

        embeddedFilesTree.setNames(allEmbeddedFiles);
        log.info("Deleted attachment: '{}'", attachmentName);

        return document;
    }

    /**
     * Entry whose name matches the target. A case-sensitive match wins outright; otherwise a
     * case-insensitive full-name match is only used when it is unique, so Report.pdf/REPORT.PDF
     * cannot resolve by map order. Falls back to simplified and decoded matching only when no full
     * name matches, and only when that fallback is unambiguous.
     */
    private Optional<Map.Entry<String, PDComplexFileSpecification>> findAttachmentEntry(
            Map<String, PDComplexFileSpecification> embeddedFiles, String targetName) {
        if (StringUtils.isBlank(targetName)) {
            return Optional.empty();
        }
        String normTarget = targetName.trim();

        Map.Entry<String, PDComplexFileSpecification> caseInsensitive = null;
        for (Map.Entry<String, PDComplexFileSpecification> entry : embeddedFiles.entrySet()) {
            String candidateName = determineFilename(entry.getKey(), entry.getValue());
            if (normTarget.equals(candidateName) || normTarget.equals(entry.getKey())) {
                return Optional.of(entry);
            }
            if (normTarget.equalsIgnoreCase(candidateName)
                    || normTarget.equalsIgnoreCase(entry.getKey())) {
                if (caseInsensitive != null) {
                    return Optional.empty();
                }
                caseInsensitive = entry;
            }
        }
        if (caseInsensitive != null) {
            return Optional.of(caseInsensitive);
        }

        Map.Entry<String, PDComplexFileSpecification> fallback = null;
        for (Map.Entry<String, PDComplexFileSpecification> entry : embeddedFiles.entrySet()) {
            if (matchesAttachmentName(
                    determineFilename(entry.getKey(), entry.getValue()),
                    entry.getKey(),
                    targetName)) {
                if (fallback != null) {
                    return Optional.empty();
                }
                fallback = entry;
            }
        }
        return Optional.ofNullable(fallback);
    }

    private boolean matchesAttachmentName(
            String candidateName, String entryKey, String targetName) {
        if (StringUtils.isBlank(targetName)) {
            return false;
        }
        String normTarget = targetName.trim();
        if (normTarget.equalsIgnoreCase(candidateName) || normTarget.equalsIgnoreCase(entryKey)) {
            return true;
        }
        String simpleCandidate = Filenames.toSimpleFileName(candidateName);
        String simpleKey = Filenames.toSimpleFileName(entryKey);
        String simpleTarget = Filenames.toSimpleFileName(normTarget);
        if (simpleTarget.equalsIgnoreCase(simpleCandidate)
                || simpleTarget.equalsIgnoreCase(simpleKey)) {
            return true;
        }
        // URL-decoded comparison so a client that sends %20 etc. still matches; malformed
        // percent-encodings are just not a match rather than a hard failure.
        try {
            String decodedTarget = decodeAttachmentName(normTarget);
            String decodedCandidate = decodeAttachmentName(candidateName);
            String decodedKey = decodeAttachmentName(entryKey);
            if (decodedTarget.equalsIgnoreCase(decodedCandidate)
                    || decodedTarget.equalsIgnoreCase(decodedKey)) {
                return true;
            }
        } catch (IllegalArgumentException malformedEncoding) {
            // not a match
        }
        return false;
    }

    /**
     * Percent-decodes a client-supplied name while keeping literal '+' characters. URLDecoder alone
     * form-decodes '+' to a space, which would make a request for "a b.txt" match an attachment
     * named "a+b.txt".
     */
    private static String decodeAttachmentName(String name) {
        return java.net.URLDecoder.decode(
                name.replace("+", "%2B"), java.nio.charset.StandardCharsets.UTF_8);
    }

    private String sanitizeFilename(String candidate) {
        String sanitized = Filenames.toSimpleFileName(candidate);
        if (StringUtils.isBlank(sanitized)) {
            sanitized = generateDefaultFilename();
        }
        return sanitized;
    }

    private String generateDefaultFilename() {
        return "unknown_attachment_" + System.currentTimeMillis();
    }

    private Optional<byte[]> readAttachmentData(PDEmbeddedFile embeddedFile) throws IOException {
        try (var inputStream = embeddedFile.createInputStream();
                var buffer = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            long total = 0L;
            int read;
            while ((read = inputStream.read(chunk)) != -1) {
                total += read;
                if (maxAttachmentSizeBytes > 0 && total > maxAttachmentSizeBytes) {
                    return Optional.empty();
                }
                buffer.write(chunk, 0, read);
            }
            return Optional.of(buffer.toByteArray());
        }
    }

    private void collectEmbeddedFiles(
            PDNameTreeNode<PDComplexFileSpecification> node,
            Map<String, PDComplexFileSpecification> collector)
            throws IOException {
        collectEmbeddedFiles(node, collector, Collections.newSetFromMap(new IdentityHashMap<>()));
    }

    // A node can be listed in several /Kids arrays or be its own ancestor; visit each one once
    private void collectEmbeddedFiles(
            PDNameTreeNode<PDComplexFileSpecification> node,
            Map<String, PDComplexFileSpecification> collector,
            Set<COSDictionary> visited)
            throws IOException {
        if (node == null || !visited.add(node.getCOSObject())) {
            return;
        }

        Map<String, PDComplexFileSpecification> names = node.getNames();
        if (names != null) {
            collector.putAll(names);
        }

        List<PDNameTreeNode<PDComplexFileSpecification>> kids = node.getKids();
        if (kids != null) {
            for (PDNameTreeNode<PDComplexFileSpecification> kid : kids) {
                collectEmbeddedFiles(kid, collector, visited);
            }
        }
    }

    private PDEmbeddedFile getEmbeddedFile(PDFileSpecification fileSpecification) {
        if (!(fileSpecification instanceof PDComplexFileSpecification complexSpecification)) {
            return null;
        }

        if (complexSpecification.getEmbeddedFileUnicode() != null) {
            return complexSpecification.getEmbeddedFileUnicode();
        }
        if (complexSpecification.getEmbeddedFile() != null) {
            return complexSpecification.getEmbeddedFile();
        }
        if (complexSpecification.getEmbeddedFileDos() != null) {
            return complexSpecification.getEmbeddedFileDos();
        }
        if (complexSpecification.getEmbeddedFileMac() != null) {
            return complexSpecification.getEmbeddedFileMac();
        }
        return complexSpecification.getEmbeddedFileUnix();
    }

    private String determineFilename(String key, PDComplexFileSpecification specification) {
        if (specification == null) {
            return fallbackFilename(key);
        }

        String name = specification.getFileUnicode();
        if (StringUtils.isBlank(name)) {
            name = specification.getFilename();
        }
        if (StringUtils.isBlank(name)) {
            name = specification.getFile();
        }
        if (StringUtils.isBlank(name)) {
            name = key;
        }
        return fallbackFilename(name);
    }

    private String fallbackFilename(String candidate) {
        if (StringUtils.isBlank(candidate)) {
            return "unknown_attachment_" + System.currentTimeMillis();
        }
        return candidate;
    }

    private String ensureUniqueFilename(String filename, Set<String> usedNames) {
        String baseName = filename;
        String extension = "";
        int lastDot = filename.lastIndexOf('.');
        if (lastDot > 0 && lastDot < filename.length() - 1) {
            baseName = filename.substring(0, lastDot);
            extension = filename.substring(lastDot);
        }

        String uniqueName = filename;
        int counter = 1;
        while (usedNames.contains(uniqueName)) {
            uniqueName = baseName + "_" + counter + extension;
            counter++;
        }

        usedNames.add(uniqueName);
        return uniqueName;
    }

    private PDEmbeddedFilesNameTreeNode getEmbeddedFilesTree(PDDocument document) {
        PDDocumentCatalog catalog = document.getDocumentCatalog();
        PDDocumentNameDictionary documentNames = catalog.getNames();

        if (documentNames == null) {
            documentNames = new PDDocumentNameDictionary(catalog);
        }

        catalog.setNames(documentNames);
        PDEmbeddedFilesNameTreeNode embeddedFilesTree = documentNames.getEmbeddedFiles();

        if (embeddedFilesTree == null) {
            embeddedFilesTree = new PDEmbeddedFilesNameTreeNode();
            documentNames.setEmbeddedFiles(embeddedFilesTree);
        }
        return embeddedFilesTree;
    }
}
