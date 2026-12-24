package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.HexFormat;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.cos.COSString;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDField;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;
import org.apache.pdfbox.pdmodel.interactive.form.PDTerminalField;

/**
 * Whether a signature certifies its document (ISO 32000-2 12.8.2.2, DocMDP) and whether the
 * revisions after it stay within the permissions it grants.
 *
 * <p>Compares the certified revision with the whole file: page count, each page's dictionary and
 * everything it draws, annotations, form field values, signature fields and the catalog. Document
 * Security Store updates and document timestamps are allowed at every level. Not compared: the
 * catalog's XMP metadata, version and extensions, the trailer's Info dictionary and the AcroForm's
 * own entries, so changes there are not reported. A change that leaves the compared objects equal
 * (an object rewritten with the same content) is not a violation.
 */
public final class CertificationInspector {

    public static final String PAGES = "pages";
    public static final String PAGE_CONTENT = "page-content";
    public static final String ANNOTATIONS = "annotations";
    public static final String FORM_FIELDS = "form-fields";
    public static final String SIGNATURES = "signatures";
    public static final String DOCUMENT = "document";

    private static final Set<COSName> BACK_REFERENCES =
            Set.of(COSName.PARENT, COSName.P, COSName.ANNOTS);
    // Version and extensions too: LT producers declare the DSS extension (ESIC) with it.
    private static final Set<COSName> UNCOMPARED_CATALOG_ENTRIES =
            Set.of(
                    COSName.ACRO_FORM,
                    COSName.PAGES,
                    COSName.METADATA,
                    COSName.getPDFName("DSS"),
                    COSName.VERSION,
                    COSName.getPDFName("Extensions"));
    private static final List<COSName> INHERITABLE =
            List.of(COSName.RESOURCES, COSName.MEDIA_BOX, COSName.CROP_BOX, COSName.ROTATE);
    // Caps /Parent walks, which a crafted file can make loop.
    private static final int MAX_PARENT_DEPTH = 64;

    private CertificationInspector() {}

    /**
     * @param level DocMDP /P, null unless certifying
     * @param violations codes from this class's constants, empty when later revisions stay within
     *     {@code level}
     */
    public record Certification(boolean certifying, Integer level, List<String> violations) {
        static final Certification NONE = new Certification(false, null, List.of());
    }

    /**
     * @param pdf the whole file {@code document} was loaded from, used to read the certified
     *     revision
     */
    public static Certification inspect(byte[] pdf, PDDocument document, PDSignature signature)
            throws IOException {
        long end = LongTermValidationInspector.revisionEnd(signature);
        if (end <= 0 || end >= pdf.length) {
            Integer level = docMdpLevel(document, signature);
            return level == null ? Certification.NONE : new Certification(true, level, List.of());
        }
        try (PDDocument certified = loadRevision(pdf, end)) {
            // Only the signed revision counts: a later one can redefine /P or add or drop /Perms.
            Integer level = signedLevel(certified, signature);
            if (level == null) {
                return Certification.NONE;
            }
            return new Certification(
                    true, level, List.copyOf(new Comparison(certified, document, level).run()));
        }
    }

    // Reads the shared bytes in place: a copy per signature would multiply a large file in memory.
    static PDDocument loadRevision(byte[] pdf, long end) throws IOException {
        return Loader.loadPDF(new RandomAccessReadBuffer(pdf).createView(0, end));
    }

    private static Integer signedLevel(PDDocument revision, PDSignature signature)
            throws IOException {
        for (PDSignature candidate : revision.getSignatureDictionaries()) {
            if (Arrays.equals(candidate.getByteRange(), signature.getByteRange())) {
                return docMdpLevel(revision, candidate);
            }
        }
        return null;
    }

    /**
     * Whether every revision after the first {@code signedLength} bytes of {@code pdf} only adds
     * validation data: a Document Security Store or document timestamps, which PAdES B-LT and B-LTA
     * append after the signature by design.
     */
    public static boolean onlyValidationDataAfter(
            byte[] pdf, PDDocument document, long signedLength) throws IOException {
        if (signedLength <= 0 || signedLength >= pdf.length) {
            return true;
        }
        try (PDDocument signed = loadRevision(pdf, signedLength)) {
            return new Comparison(signed, document, 1).run().isEmpty();
        }
    }

    // Viewers honour a DocMDP reference only on the signature the catalog's /Perms names.
    private static Integer docMdpLevel(PDDocument document, PDSignature signature) {
        COSDictionary perms =
                document.getDocumentCatalog().getCOSObject().getCOSDictionary(COSName.PERMS);
        if (perms == null
                || perms.getDictionaryObject(COSName.DOCMDP) != signature.getCOSObject()) {
            return null;
        }
        COSArray references = signature.getCOSObject().getCOSArray(COSName.getPDFName("Reference"));
        if (references == null) {
            return null;
        }
        for (COSBase item : references) {
            COSBase resolved = item instanceof COSObject object ? object.getObject() : item;
            if (resolved instanceof COSDictionary reference
                    && COSName.DOCMDP.equals(
                            reference.getCOSName(COSName.getPDFName("TransformMethod")))) {
                COSDictionary params =
                        reference.getCOSDictionary(COSName.getPDFName("TransformParams"));
                int p = params != null ? params.getInt(COSName.P, 2) : 2;
                return p >= 1 && p <= 3 ? p : 2;
            }
        }
        return null;
    }

    private static final class Comparison {
        private final PDDocument before;
        private final PDDocument after;
        private final int level;
        private final Set<String> violations = new LinkedHashSet<>();

        Comparison(PDDocument before, PDDocument after, int level) {
            this.before = before;
            this.after = after;
            this.level = level;
        }

        Set<String> run() throws IOException {
            comparePages();
            compareFields();
            if (!hash(before.getDocumentCatalog().getCOSObject(), UNCOMPARED_CATALOG_ENTRIES)
                    .equals(
                            hash(
                                    after.getDocumentCatalog().getCOSObject(),
                                    UNCOMPARED_CATALOG_ENTRIES))) {
                violations.add(DOCUMENT);
            }
            return violations;
        }

        private void comparePages() throws IOException {
            int count = before.getNumberOfPages();
            if (count != after.getNumberOfPages()) {
                violations.add(PAGES);
                count = Math.min(count, after.getNumberOfPages());
            }
            for (int i = 0; i < count; i++) {
                COSDictionary was = before.getPage(i).getCOSObject();
                COSDictionary is = after.getPage(i).getCOSObject();
                if (!pageHash(was).equals(pageHash(is))) {
                    violations.add(PAGE_CONTENT);
                }
                compareAnnotations(annotations(was), annotations(is));
            }
        }

        private void compareAnnotations(
                Map<String, COSDictionary> was, Map<String, COSDictionary> is) throws IOException {
            for (Map.Entry<String, COSDictionary> entry : is.entrySet()) {
                COSDictionary annotation = entry.getValue();
                COSDictionary previous = was.get(entry.getKey());
                if (previous == null) {
                    added(annotation);
                } else if (!hash(previous, Set.of()).equals(hash(annotation, Set.of()))) {
                    changed(annotation);
                }
            }
            for (Map.Entry<String, COSDictionary> entry : was.entrySet()) {
                if (!is.containsKey(entry.getKey())) {
                    if (isWidget(entry.getValue())) {
                        violations.add(FORM_FIELDS);
                    } else {
                        addIf(level < 3, ANNOTATIONS);
                    }
                }
            }
        }

        private void added(COSDictionary annotation) {
            if (!isWidget(annotation)) {
                addIf(level < 3, ANNOTATIONS);
            } else if (!isSignatureWidget(annotation)) {
                violations.add(FORM_FIELDS);
            } else if (!isDocumentTimestamp(signatureValue(annotation))) {
                addIf(level < 2, SIGNATURES);
            }
        }

        private void changed(COSDictionary annotation) {
            if (!isWidget(annotation)) {
                addIf(level < 3, ANNOTATIONS);
            } else if (isSignatureWidget(annotation)) {
                addIf(level < 2 && !isDocumentTimestamp(signatureValue(annotation)), SIGNATURES);
            } else {
                addIf(level < 2, FORM_FIELDS);
            }
        }

        private void compareFields() throws IOException {
            Map<String, PDField> was = fields(before);
            Map<String, PDField> is = fields(after);
            for (Map.Entry<String, PDField> entry : is.entrySet()) {
                PDField field = entry.getValue();
                PDField previous = was.get(entry.getKey());
                if (field instanceof PDSignatureField signatureField) {
                    COSBase value = signatureField.getCOSObject().getDictionaryObject(COSName.V);
                    COSBase previousValue =
                            previous != null
                                    ? previous.getCOSObject().getDictionaryObject(COSName.V)
                                    : null;
                    boolean newlySigned = value != null && previousValue == null;
                    if (newlySigned && !isDocumentTimestamp(value)) {
                        addIf(level < 2, SIGNATURES);
                    } else if (previous == null && value == null) {
                        addIf(level < 2, SIGNATURES);
                    }
                } else if (previous == null) {
                    violations.add(FORM_FIELDS);
                } else if (!hash(previous.getCOSObject().getDictionaryObject(COSName.V))
                        .equals(hash(field.getCOSObject().getDictionaryObject(COSName.V)))) {
                    addIf(level < 2, FORM_FIELDS);
                }
            }
            for (String name : was.keySet()) {
                if (!is.containsKey(name)) {
                    violations.add(FORM_FIELDS);
                }
            }
        }

        private void addIf(boolean condition, String code) {
            if (condition) {
                violations.add(code);
            }
        }
    }

    private static Map<String, COSDictionary> annotations(COSDictionary page) {
        Map<String, COSDictionary> result = new LinkedHashMap<>();
        COSArray annots = page.getCOSArray(COSName.ANNOTS);
        if (annots == null) {
            return result;
        }
        int direct = 0;
        for (COSBase item : annots) {
            if (item instanceof COSObject object && object.getObject() instanceof COSDictionary d) {
                result.put(object.getKey().toString(), d);
            } else if (item instanceof COSDictionary d) {
                result.put("direct-" + direct++, d);
            }
        }
        return result;
    }

    private static Map<String, PDField> fields(PDDocument document) {
        Map<String, PDField> result = new LinkedHashMap<>();
        PDAcroForm form = document.getDocumentCatalog().getAcroForm(null);
        if (form == null) {
            return result;
        }
        for (PDField field : form.getFieldTree()) {
            if (field instanceof PDTerminalField) {
                result.put(field.getFullyQualifiedName(), field);
            }
        }
        return result;
    }

    private static boolean isWidget(COSDictionary annotation) {
        return COSName.WIDGET.equals(annotation.getCOSName(COSName.SUBTYPE));
    }

    private static boolean isSignatureWidget(COSDictionary annotation) {
        return COSName.SIG.equals(inherited(annotation, COSName.FT));
    }

    private static COSBase signatureValue(COSDictionary annotation) {
        return inherited(annotation, COSName.V);
    }

    private static COSBase inherited(COSDictionary node, COSName key) {
        for (int depth = 0; node != null && depth < MAX_PARENT_DEPTH; depth++) {
            COSBase value = node.getDictionaryObject(key);
            if (value != null) {
                return value;
            }
            node = node.getCOSDictionary(COSName.PARENT);
        }
        return null;
    }

    // The hash skips /Parent, so fold in what the page inherits from the page tree.
    private static String pageHash(COSDictionary page) throws IOException {
        COSDictionary effective = new COSDictionary(page);
        for (COSName key : INHERITABLE) {
            COSBase value = inherited(page, key);
            if (value != null) {
                effective.setItem(key, value);
            }
        }
        return hash(effective, Set.of());
    }

    private static boolean isDocumentTimestamp(COSBase value) {
        return value instanceof COSDictionary signature
                && COSName.DOC_TIME_STAMP.equals(signature.getCOSName(COSName.TYPE));
    }

    private static String hash(COSBase base) throws IOException {
        return hash(base, Set.of());
    }

    private static String hash(COSBase base, Set<COSName> skipAtTop) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        new Hasher(digest).write(base, skipAtTop);
        return HexFormat.of().formatHex(digest.digest());
    }

    // Hashes an object and everything it reaches by content, not by object number, so a revision
    // that rewrites an object unchanged compares equal. Back-references (/Parent, /P, /Annots) are
    // left out: following them would pull the whole page tree, and its annotations, into every
    // hash, and annotations are compared on their own.
    private static final class Hasher {
        private record Node(COSBase base, Set<COSName> skip) {}

        private record Raw(COSStream stream) {}

        private final MessageDigest digest;
        private final Map<COSBase, Integer> seen = new IdentityHashMap<>();

        Hasher(MessageDigest digest) {
            this.digest = digest;
        }

        // An explicit stack, not recursion: a long outline /Next chain overflows the call stack.
        void write(COSBase base, Set<COSName> skip) throws IOException {
            Deque<Object> work = new ArrayDeque<>();
            work.push(new Node(base, skip));
            while (!work.isEmpty()) {
                Object next = work.pop();
                if (next instanceof String text) {
                    token(text);
                } else if (next instanceof Raw raw) {
                    try (InputStream in = raw.stream().createRawInputStream()) {
                        byte[] buffer = new byte[8192];
                        for (int read; (read = in.read(buffer)) > 0; ) {
                            digest.update(buffer, 0, read);
                        }
                    }
                } else {
                    List<Object> parts = visit((Node) next);
                    for (int i = parts.size() - 1; i >= 0; i--) {
                        work.push(parts.get(i));
                    }
                }
            }
        }

        // Writes the node's opening token and returns what follows it, in order.
        private List<Object> visit(Node node) {
            COSBase base = node.base();
            COSBase value = base instanceof COSObject object ? object.getObject() : base;
            List<Object> parts = new ArrayList<>();
            if (value == null) {
                token("null");
                return parts;
            }
            Integer index = seen.get(value);
            if (index != null) {
                token("@" + index);
                return parts;
            }
            if (value instanceof COSDictionary dictionary) {
                seen.put(value, seen.size());
                token(value instanceof COSStream ? "stream{" : "dict{");
                List<COSName> keys = new ArrayList<>(dictionary.keySet());
                Collections.sort(keys);
                for (COSName key : keys) {
                    if (node.skip().contains(key) || BACK_REFERENCES.contains(key)) {
                        continue;
                    }
                    parts.add("/" + key.getName());
                    parts.add(new Node(dictionary.getItem(key), Set.of()));
                }
                if (value instanceof COSStream stream) {
                    parts.add(new Raw(stream));
                }
                parts.add("}");
            } else if (value instanceof COSArray array) {
                seen.put(value, seen.size());
                token("[");
                for (COSBase item : array) {
                    parts.add(new Node(item, Set.of()));
                }
                parts.add("]");
            } else if (value instanceof COSString string) {
                token("(" + HexFormat.of().formatHex(string.getBytes()) + ")");
            } else if (value instanceof COSName name) {
                token("/" + name.getName());
            } else {
                token(value.toString());
            }
            return parts;
        }

        private void token(String text) {
            digest.update(text.getBytes(StandardCharsets.UTF_8));
            digest.update((byte) 0);
        }
    }
}
