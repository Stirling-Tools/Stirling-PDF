package stirling.software.SPDF.controller.api.security;

import java.awt.*;
import java.awt.geom.AffineTransform;
import java.beans.PropertyEditorSupport;
import java.io.*;
import java.security.*;
import java.security.cert.Certificate;
import java.security.cert.CertificateEncodingException;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSInteger;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSUpdateInfo;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.COSObjectable;
import org.apache.pdfbox.pdmodel.common.PDNumberTreeNode;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDObjectReference;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDStructureElement;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDStructureNode;
import org.apache.pdfbox.pdmodel.documentinterchange.logicalstructure.PDStructureTreeRoot;
import org.apache.pdfbox.pdmodel.documentinterchange.taggedpdf.StandardStructureTypes;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.pdmodel.graphics.state.PDExtendedGraphicsState;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceDictionary;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.SignatureOptions;
import org.apache.pdfbox.pdmodel.interactive.form.PDAcroForm;
import org.apache.pdfbox.pdmodel.interactive.form.PDField;
import org.apache.pdfbox.pdmodel.interactive.form.PDSignatureField;
import org.apache.pdfbox.util.Matrix;
import org.bouncycastle.asn1.ASN1Encodable;
import org.bouncycastle.asn1.ASN1Integer;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.ASN1Sequence;
import org.bouncycastle.asn1.misc.MiscObjectIdentifiers;
import org.bouncycastle.asn1.misc.ScryptParams;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.KeyDerivationFunc;
import org.bouncycastle.asn1.pkcs.PBES2Parameters;
import org.bouncycastle.asn1.pkcs.PBKDF2Params;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.PrivateKeyInfo;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.bouncycastle.openssl.PEMDecryptorProvider;
import org.bouncycastle.openssl.PEMEncryptedKeyPair;
import org.bouncycastle.openssl.PEMKeyPair;
import org.bouncycastle.openssl.PEMParser;
import org.bouncycastle.openssl.jcajce.JcaPEMKeyConverter;
import org.bouncycastle.openssl.jcajce.JceOpenSSLPKCS8DecryptorProviderBuilder;
import org.bouncycastle.openssl.jcajce.JcePEMDecryptorProviderBuilder;
import org.bouncycastle.operator.InputDecryptorProvider;
import org.bouncycastle.operator.OperatorCreationException;
import org.bouncycastle.pkcs.PKCS8EncryptedPrivateKeyInfo;
import org.bouncycastle.pkcs.PKCSException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.bind.annotation.InitBinder;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import io.micrometer.common.util.StringUtils;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

import jakarta.servlet.http.HttpServletRequest;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.StandardPdfResponse;
import stirling.software.SPDF.model.api.security.CertificateInfoRequest;
import stirling.software.SPDF.model.api.security.HardwareCertificateInfo;
import stirling.software.SPDF.model.api.security.SignPDFWithCertRequest;
import stirling.software.SPDF.pdf.signature.CreateSignatureBase;
import stirling.software.SPDF.pdf.signature.DistinguishedNames;
import stirling.software.SPDF.pdf.signature.DocMdpPermissions;
import stirling.software.SPDF.pdf.signature.SignatureStampPlacement;
import stirling.software.SPDF.pdf.signature.SignatureTextWriter;
import stirling.software.SPDF.pdf.signature.StampLayout;
import stirling.software.SPDF.pdf.signature.StampStyle;
import stirling.software.SPDF.service.HardwareKeyStoreService;
import stirling.software.SPDF.service.PadesSignatureService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.service.PdfSigningService;
import stirling.software.common.service.ServerCertificateServiceInterface;
import stirling.software.common.service.SignatureLogoStore;
import stirling.software.common.signing.PadesLevel;
import stirling.software.common.signing.SignatureLevelPolicy;
import stirling.software.common.signing.SignatureProfile;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.GeneralUtils;
import stirling.software.common.util.KeyDerivationLimits;
import stirling.software.common.util.KeystoreLimits;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.WebResponseUtils;

@RestController
@RequestMapping("/api/v1/security")
@Slf4j
@Tag(name = "Security", description = "Security APIs")
public class CertSignController {

    private static final int SIGNER_INFO_ALLOWANCE = 4096;

    /** The PAdES level the signed PDF reached, for example {@code B-LT}. */
    public static final String SIGNATURE_LEVEL_HEADER = "X-Stirling-Signature-Level";

    private static final Set<ASN1ObjectIdentifier> ALLOWED_PBKDF2_PRFS =
            Set.of(
                    PKCSObjectIdentifiers.id_hmacWithSHA1,
                    PKCSObjectIdentifiers.id_hmacWithSHA224,
                    PKCSObjectIdentifiers.id_hmacWithSHA256,
                    PKCSObjectIdentifiers.id_hmacWithSHA384,
                    PKCSObjectIdentifiers.id_hmacWithSHA512,
                    NISTObjectIdentifiers.id_hmacWithSHA3_224,
                    NISTObjectIdentifiers.id_hmacWithSHA3_256,
                    NISTObjectIdentifiers.id_hmacWithSHA3_384,
                    NISTObjectIdentifiers.id_hmacWithSHA3_512);

    static {
        Security.addProvider(new BouncyCastleProvider());
    }

    @InitBinder
    public void initBinder(WebDataBinder binder) {
        binder.registerCustomEditor(
                MultipartFile.class,
                new PropertyEditorSupport() {
                    @Override
                    public void setAsText(String text) throws IllegalArgumentException {
                        setValue(null);
                    }
                });
    }

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final ServerCertificateServiceInterface serverCertificateService;
    private final TempFileManager tempFileManager;
    private final HardwareKeyStoreService hardwareKeyStoreService;
    private final SignatureLogoStore signatureLogoStore;
    private final PadesSignatureService padesSignatureService;
    private final ApplicationProperties applicationProperties;

    public CertSignController(
            CustomPDFDocumentFactory pdfDocumentFactory,
            @Autowired(required = false) ServerCertificateServiceInterface serverCertificateService,
            TempFileManager tempFileManager,
            HardwareKeyStoreService hardwareKeyStoreService,
            SignatureLogoStore signatureLogoStore,
            PadesSignatureService padesSignatureService,
            ApplicationProperties applicationProperties) {
        this.pdfDocumentFactory = pdfDocumentFactory;
        this.serverCertificateService = serverCertificateService;
        this.tempFileManager = tempFileManager;
        this.hardwareKeyStoreService = hardwareKeyStoreService;
        this.signatureLogoStore = signatureLogoStore;
        this.padesSignatureService = padesSignatureService;
        this.applicationProperties = applicationProperties;
    }

    @GetMapping(value = "/cert-sign/logo", produces = MediaType.IMAGE_PNG_VALUE)
    @Operation(
            summary = "Get the signature watermark logo",
            description =
                    "The logo drawn faded behind visible signatures when showWatermark is set, as a"
                            + " PNG: the organisation's when an admin has uploaded one, else the"
                            + " Stirling PDF logo. The X-Signature-Logo header says which (custom"
                            + " or default).")
    public ResponseEntity<byte[]> getSignatureLogo() throws IOException {
        boolean custom = signatureLogoStore.read().isPresent();
        return ResponseEntity.ok()
                .header("X-Signature-Logo", custom ? "custom" : "default")
                .body(signatureLogoStore.effective());
    }

    @GetMapping("/cert-sign/server-certificate")
    @Operation(
            summary = "Describe the server signing certificate",
            description =
                    "The identity that signing with certType=SERVER uses: name, issuer and validity."
                            + " 404 when no server certificate is available.")
    public ResponseEntity<HardwareCertificateInfo> getServerCertificate() throws Exception {
        if (serverCertificateService == null
                || !serverCertificateService.isEnabled()
                || !serverCertificateService.hasServerCertificate()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(
                HardwareKeyStoreService.toInfo(
                        "server", serverCertificateService.getServerCertificate(), "SERVER", null));
    }

    @PostMapping(
            value = "/cert-sign/certificate-info",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Describe an uploaded signing certificate",
            description =
                    "The certificate a PEM, PKCS12/PFX or JKS upload would sign with: name,"
                            + " issuer and validity, so the signer can be shown before signing."
                            + " Nothing is stored.")
    public HardwareCertificateInfo describeCertificate(
            @ModelAttribute CertificateInfoRequest request) throws Exception {
        String certType = Objects.toString(request.getCertType(), "");
        String password = Objects.toString(request.getPassword(), "");
        X509Certificate cert =
                switch (certType) {
                    case "PEM" ->
                            (X509Certificate)
                                    getCertificateFromPEM(
                                            validateFilePresent(
                                                            request.getCertFile(),
                                                            "PEM certificate",
                                                            "certificate file is required")
                                                    .getBytes());
                    case "PKCS12", "PFX" ->
                            signingCertificate(
                                    KeyStore.getInstance("PKCS12"),
                                    validateFilePresent(
                                            request.getP12File(),
                                            "PKCS12 keystore",
                                            "PKCS12/PFX keystore file is required"),
                                    password,
                                    "PKCS12 keystore");
                    case "JKS" ->
                            signingCertificate(
                                    KeyStore.getInstance("JKS"),
                                    validateFilePresent(
                                            request.getJksFile(),
                                            "JKS keystore",
                                            "JKS keystore file is required"),
                                    password,
                                    "JKS keystore");
                    default ->
                            throw ExceptionUtils.createIllegalArgumentException(
                                    "error.invalidArgument",
                                    "Invalid argument: {0}",
                                    "certificate type: " + certType);
                };
        return HardwareKeyStoreService.toInfo(null, cert, certType, null);
    }

    // The same entry signing would pick, so the name shown is the one that signs.
    private static X509Certificate signingCertificate(
            KeyStore ks, MultipartFile file, String password, String label) throws Exception {
        loadKeyStore(ks, file, password, label);
        return (X509Certificate)
                new CreateSignature(ks, password.toCharArray()).getCertificateChain()[0];
    }

    public static void sign(
            CustomPDFDocumentFactory pdfDocumentFactory,
            MultipartFile input,
            OutputStream output,
            CreateSignature instance,
            Boolean showSignature,
            Integer pageNumber,
            String name,
            String location,
            String reason,
            Boolean showLogo)
            throws IOException {
        sign(
                pdfDocumentFactory,
                input,
                output,
                instance,
                showSignature,
                pageNumber,
                null,
                null,
                name,
                location,
                reason,
                showLogo);
    }

    /**
     * Signs {@code input} into {@code output}. Failures propagate: {@code output} may hold partial
     * bytes afterwards, and catching them here would let the endpoint answer 200 with an empty PDF.
     * {@code pageNumber} is 0-based; {@code box} and {@code fieldName} place the visible signature
     * as {@link SignatureStampPlacement#resolve} describes.
     */
    public static void sign(
            CustomPDFDocumentFactory pdfDocumentFactory,
            MultipartFile input,
            OutputStream output,
            CreateSignature instance,
            Boolean showSignature,
            Integer pageNumber,
            SignatureStampPlacement.Box box,
            String fieldName,
            String name,
            String location,
            String reason,
            Boolean showLogo)
            throws IOException {
        sign(
                pdfDocumentFactory,
                input,
                output,
                instance,
                showSignature,
                pageNumber,
                box,
                fieldName,
                name,
                location,
                reason,
                showLogo,
                SignatureProfile.BASELINE);
    }

    /**
     * As above, as a PAdES signature built to {@code profile}. Only the signature itself is written
     * here, so B-T needs the timestamper already set on {@code instance}, and B-LT and B-LTA still
     * need {@link PadesSignatureService#extend} afterwards.
     *
     * @throws IllegalArgumentException when {@code profile} certifies a document that is already
     *     signed
     */
    public static void sign(
            CustomPDFDocumentFactory pdfDocumentFactory,
            MultipartFile input,
            OutputStream output,
            CreateSignature instance,
            Boolean showSignature,
            Integer pageNumber,
            SignatureStampPlacement.Box box,
            String fieldName,
            String name,
            String location,
            String reason,
            Boolean showLogo,
            SignatureProfile profile)
            throws IOException {
        sign(
                pdfDocumentFactory,
                input,
                output,
                instance,
                showSignature,
                pageNumber,
                box,
                fieldName,
                0,
                name,
                location,
                reason,
                showLogo,
                profile);
    }

    /** Styles {@code instance} from {@code appearance}, then signs as the overloads above do. */
    public static void sign(
            CustomPDFDocumentFactory pdfDocumentFactory,
            MultipartFile input,
            OutputStream output,
            CreateSignature instance,
            PdfSigningService.Appearance appearance,
            SignatureLogoStore signatureLogoStore)
            throws IOException {
        sign(
                pdfDocumentFactory,
                input,
                output,
                instance,
                appearance,
                signatureLogoStore,
                SignatureProfile.BASELINE);
    }

    /** As above, built to {@code profile}, styled from {@code appearance}. */
    public static void sign(
            CustomPDFDocumentFactory pdfDocumentFactory,
            MultipartFile input,
            OutputStream output,
            CreateSignature instance,
            PdfSigningService.Appearance appearance,
            SignatureLogoStore signatureLogoStore,
            SignatureProfile profile)
            throws IOException {
        instance.setStampStyle(
                StampStyle.from(
                        appearance,
                        appearance.showWatermark() ? signatureLogoStore.effective() : null));
        instance.setShowCertificateDetails(appearance.showCertificateDetails());
        SignatureStampPlacement.Box box = SignatureStampPlacement.boxOf(appearance);
        sign(
                pdfDocumentFactory,
                input,
                output,
                instance,
                appearance.showSignature(),
                appearance.pageIndex(),
                box,
                appearance.fieldName(),
                appearance.defaultSlot(),
                appearance.name(),
                appearance.location(),
                appearance.reason(),
                appearance.showWatermark(),
                profile);
    }

    private static void sign(
            CustomPDFDocumentFactory pdfDocumentFactory,
            MultipartFile input,
            OutputStream output,
            CreateSignature instance,
            Boolean showSignature,
            Integer pageNumber,
            SignatureStampPlacement.Box box,
            String fieldName,
            int defaultSlot,
            String name,
            String location,
            String reason,
            Boolean showLogo,
            SignatureProfile profile)
            throws IOException {
        try (PDDocument doc = pdfDocumentFactory.load(input)) {
            PDSignature signature = new PDSignature();
            signature.setFilter(PDSignature.FILTER_ADOBE_PPKLITE);
            signature.setSubFilter(PDSignature.SUBFILTER_ETSI_CADES_DETACHED);
            signature.setName(name);
            signature.setLocation(location);
            signature.setReason(reason);
            signature.setSignDate(Calendar.getInstance()); // PDFBox requires Calendar
            if (profile.certificationLevel() > 0) {
                if (!doc.getSignatureDictionaries().isEmpty()) {
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.certifyAlreadySigned",
                            "This PDF is already signed, so it can't be certified (locked). Sign"
                                    + " it without certifying (certificationLevel 0).");
                }
                DocMdpPermissions.apply(doc, signature, profile.certificationLevel());
            }
            try (SignatureOptions signatureOptions = new SignatureOptions()) {
                signatureOptions.setPreferredSignatureSize(
                        signatureReservation(instance.getCertificateChain())
                                + (profile.timestamped()
                                        ? PadesSignatureService.TIMESTAMP_ALLOWANCE
                                        : 0));
                if (Boolean.TRUE.equals(showSignature)) {
                    SignatureStampPlacement placement =
                            SignatureStampPlacement.resolve(
                                    doc, pageNumber, box, fieldName, defaultSlot);
                    if (placement.field() != null) {
                        // addSignature signs into the existing field whose /V is this signature.
                        placement.field().getCOSObject().setItem(COSName.V, signature);
                    }
                    signatureOptions.setVisualSignature(
                            instance.createVisibleSignature(doc, signature, placement, showLogo));
                    signatureOptions.setPage(placement.pageIndex());
                }
                doc.addSignature(signature, instance, signatureOptions);
                makeSignatureWidgetAccessible(doc, signature, instance.signerName());
                doc.saveIncremental(output);
            }
        }
    }

    static int signatureReservation(Certificate[] chain) throws IOException {
        int certificateBytes = 0;
        if (chain != null) {
            try {
                for (Certificate certificate : chain) {
                    certificateBytes += certificate.getEncoded().length;
                }
            } catch (CertificateEncodingException e) {
                throw new IOException("Could not encode the signing certificate chain", e);
            }
        }
        return Math.max(
                SignatureOptions.DEFAULT_SIGNATURE_SIZE, certificateBytes + SIGNER_INFO_ALLOWANCE);
    }

    /**
     * Gives the signature widget, visible or not, what PDF/UA-1 7.18 asks of every widget: a
     * description (/TU and /Contents), structure tab order on its page, and, in a tagged document,
     * a Form structure element that owns it. Incremental saving writes only objects flagged as
     * updated, so every touched object is flagged.
     */
    private static void makeSignatureWidgetAccessible(
            PDDocument doc, PDSignature signature, String signerName) throws IOException {
        PDSignatureField field = findSignatureField(doc, signature);
        if (field == null) {
            return;
        }
        PDAnnotationWidget widget = field.getWidgets().getFirst();
        PDPage page = pageOf(doc, widget);
        String description = "Digital signature by " + signerName;
        if (StringUtils.isBlank(field.getAlternateFieldName())) {
            field.setAlternateFieldName(description);
        }
        if (StringUtils.isBlank(widget.getContents())) {
            widget.setContents(description);
        }
        page.getCOSObject().setName(COSName.getPDFName("Tabs"), "S");
        markUpdated(page.getCOSObject(), field.getCOSObject(), widget.getCOSObject());

        PDStructureTreeRoot root = doc.getDocumentCatalog().getStructureTreeRoot();
        if (root != null && widget.getStructParent() < 0) {
            tagSignatureWidget(root, page, widget, description);
        }
    }

    private static PDPage pageOf(PDDocument doc, PDAnnotationWidget widget) throws IOException {
        if (widget.getPage() != null) {
            return widget.getPage();
        }
        for (PDPage page : doc.getPages()) {
            for (var annotation : page.getAnnotations()) {
                if (annotation.getCOSObject() == widget.getCOSObject()) {
                    return page;
                }
            }
        }
        return doc.getPage(0);
    }

    private static PDSignatureField findSignatureField(PDDocument doc, PDSignature signature)
            throws IOException {
        for (PDSignatureField field : doc.getSignatureFields()) {
            if (field.getCOSObject().getDictionaryObject(COSName.V) == signature.getCOSObject()) {
                return field;
            }
        }
        return null;
    }

    private static void tagSignatureWidget(
            PDStructureTreeRoot root, PDPage page, PDAnnotationWidget widget, String description)
            throws IOException {
        int key = parentTreeKey(root);
        PDStructureNode parent = root;
        for (Object kid : root.getKids()) {
            if (kid instanceof PDStructureElement element) {
                parent = element;
                break;
            }
        }
        PDStructureElement form = new PDStructureElement(StandardStructureTypes.FORM, parent);
        form.setPage(page);
        form.setAlternateDescription(description);
        PDObjectReference reference = new PDObjectReference();
        reference.setReferencedObject(widget);
        form.appendKid(reference);
        parent.appendKid(form);

        widget.setStructParent(key);
        addParentTreeEntry(root, key, form);
        root.setParentTreeNextKey(key + 1);

        markUpdated(
                root.getCOSObject(),
                parent.getCOSObject(),
                parent.getCOSObject().getDictionaryObject(COSName.K),
                widget.getCOSObject());
    }

    /**
     * The parent-tree key for a new entry: past every key in use and the root's next key.
     *
     * @throws IllegalArgumentException when no key is left whose successor still fits the
     *     /ParentTreeNextKey integer, checked before anything is changed
     */
    static int parentTreeKey(PDStructureTreeRoot root) throws IOException {
        long key = Math.max(root.getParentTreeNextKey(), nextParentTreeKey(root.getParentTree()));
        if (key >= Integer.MAX_VALUE) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "fileInput - the PDF's structure tree has no parent-tree key left for the"
                            + " signature");
        }
        return (int) key;
    }

    private static long nextParentTreeKey(PDNumberTreeNode parentTree) throws IOException {
        if (parentTree == null) {
            return 0;
        }
        long max = -1;
        Map<Integer, COSObjectable> numbers = parentTree.getNumbers();
        if (numbers != null) {
            for (Integer number : numbers.keySet()) {
                max = Math.max(max, number);
            }
        }
        List<PDNumberTreeNode> kids = parentTree.getKids();
        if (kids != null) {
            for (PDNumberTreeNode kid : kids) {
                max = Math.max(max, nextParentTreeKey(kid) - 1);
            }
        }
        return max + 1;
    }

    // Appends past every existing key, so a new leaf at the end of /Kids keeps the tree sorted.
    private static void addParentTreeEntry(
            PDStructureTreeRoot root, int key, PDStructureElement value) {
        PDNumberTreeNode parentTree = root.getParentTree();
        if (parentTree == null) {
            parentTree = new PDNumberTreeNode(COSBase.class);
            root.setParentTree(parentTree);
        }
        COSDictionary treeDict = parentTree.getCOSObject();
        COSArray kids = treeDict.getCOSArray(COSName.KIDS);
        if (kids == null) {
            COSArray nums = treeDict.getCOSArray(COSName.NUMS);
            if (nums == null) {
                nums = new COSArray();
                treeDict.setItem(COSName.NUMS, nums);
            }
            nums.add(COSInteger.get(key));
            nums.add(value);
            markUpdated(treeDict, nums);
            return;
        }
        COSArray nums = new COSArray();
        nums.add(COSInteger.get(key));
        nums.add(value);
        COSArray limits = new COSArray();
        limits.add(COSInteger.get(key));
        limits.add(COSInteger.get(key));
        COSDictionary leaf = new COSDictionary();
        leaf.setItem(COSName.NUMS, nums);
        leaf.setItem(COSName.LIMITS, limits);
        kids.add(leaf);
        markUpdated(treeDict, kids);
    }

    private static void markUpdated(COSBase... objects) {
        for (COSBase object : objects) {
            if (object instanceof COSUpdateInfo updatable) {
                updatable.setNeedToBeUpdated(true);
            }
        }
    }

    // The server certificate can be regenerated between showing it and signing; signing as a
    // different identity than the one on screen must fail rather than go ahead.
    private static void requireExpectedCertificate(
            CreateSignatureBase instance, String expectedSha256) {
        if (StringUtils.isBlank(expectedSha256)) {
            return;
        }
        X509Certificate signer = (X509Certificate) instance.getCertificateChain()[0];
        if (!HardwareKeyStoreService.sha256(signer).equalsIgnoreCase(expectedSha256.strip())) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.signingCertificateChanged",
                    "The signing certificate is not the one you reviewed. Check it and sign again.");
        }
    }

    @AutoJobPostMapping(
            consumes = {
                MediaType.MULTIPART_FORM_DATA_VALUE,
                MediaType.APPLICATION_FORM_URLENCODED_VALUE
            },
            value = "/cert-sign",
            resourceWeight = ResourceWeight.LARGE_WEIGHT)
    @StandardPdfResponse
    @ToolIO(produces = ToolFormat.PDF)
    @Operation(
            summary =
                    "Digitally sign a PDF; certType SERVER uses the server's own certificate. Run"
                            + " last: later edits invalidate it",
            description =
                    "Adds a digital signature to the PDF and returns the signed file. certType"
                            + " SERVER signs with this server's own certificate, so no file or"
                            + " password is needed, and the certificate names the server's"
                            + " organisation; set name to show a person as the signer. PEM, PKCS12/PFX and JKS sign"
                            + " with an uploaded certificate and key; WINDOWS_STORE, MACOS_KEYCHAIN and"
                            + " PKCS11 work only in the desktop app. Make signing the last change to the file:"
                            + " any later edit (compress, watermark, add a password, flatten and"
                            + " so on) invalidates the signature. Set showSignature to add a"
                            + " visible signature box: into an empty signature field with"
                            + " fieldName, at x/y/width/height on pageNumber, or by default 36pt"
                            + " in from the bottom-right corner of pageNumber.")
    public ResponseEntity<Resource> signPDFWithCert(
            @ModelAttribute SignPDFWithCertRequest request, HttpServletRequest httpRequest)
            throws Exception {
        MultipartFile pdf = request.getFileInput();
        String certType = request.getCertType();
        MultipartFile privateKeyFile = request.getPrivateKeyFile();
        MultipartFile certFile = request.getCertFile();
        MultipartFile p12File = request.getP12File();
        MultipartFile jksfile = request.getJksFile();
        String password = request.getPassword();
        Boolean showSignature = request.getShowSignature();
        String reason = request.getReason();
        String location = request.getLocation();
        String name = request.getName();
        // Convert 1-indexed page number (user input) to 0-indexed page number (API requirement)
        Integer pageNumber = request.getPageNumber() != null ? (request.getPageNumber() - 1) : null;
        Boolean showWatermark =
                request.getShowWatermark() != null
                        ? request.getShowWatermark()
                        : request.getShowLogo();
        MultipartFile signatureImage = request.getSignatureImage();
        if (signatureImage != null) {
            SignatureLogoStore.requireUploadSize(signatureImage.getSize(), "signatureImage");
        }
        byte[] graphicImage =
                signatureImage == null || signatureImage.isEmpty()
                        ? null
                        : SignatureLogoStore.toPng(signatureImage.getBytes(), "signatureImage");
        PdfSigningService.Appearance appearance =
                new PdfSigningService.Appearance(
                        Boolean.TRUE.equals(showSignature),
                        pageNumber,
                        request.getX(),
                        request.getY(),
                        request.getWidth(),
                        request.getHeight(),
                        request.getFieldName(),
                        0,
                        name,
                        location,
                        reason,
                        request.getStampGraphic(),
                        graphicImage,
                        Boolean.TRUE.equals(showWatermark),
                        Boolean.TRUE.equals(request.getShowCertificateDetails()),
                        request.getTimeZone(),
                        request.getSignedByLabel(),
                        request.getDateLabel(),
                        request.getReasonLabel(),
                        request.getLocationLabel());
        SignatureStampPlacement.boxOf(appearance);

        if (StringUtils.isBlank(certType)) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.optionsNotSpecified",
                    "{0} options are not specified",
                    "certificate type");
        }
        SignatureProfile profile = padesSignatureService.resolve(signatureProfile(request));

        KeyStore ks = null;
        // Unencrypted keys and password-less keystores arrive with no password: use an empty one.
        String keystorePassword = password != null ? password : "";
        Provider signingProvider = null;
        HardwareKeyStoreService.Pkcs11Session pkcs11Session = null;

        switch (certType) {
            case "PEM":
                privateKeyFile =
                        validateFilePresent(
                                privateKeyFile, "PEM private key", "private key file is required");
                certFile =
                        validateFilePresent(
                                certFile, "PEM certificate", "certificate file is required");
                ks = KeyStore.getInstance("JKS");
                ks.load(null);
                PrivateKey privateKey =
                        getPrivateKeyFromPEM(privateKeyFile.getBytes(), keystorePassword);
                Certificate cert = (Certificate) getCertificateFromPEM(certFile.getBytes());
                ks.setKeyEntry(
                        "alias",
                        privateKey,
                        keystorePassword.toCharArray(),
                        new Certificate[] {cert});
                break;
            case "PKCS12":
            case "PFX":
                p12File =
                        validateFilePresent(
                                p12File, "PKCS12 keystore", "PKCS12/PFX keystore file is required");
                ks = KeyStore.getInstance("PKCS12");
                loadKeyStore(ks, p12File, keystorePassword, "PKCS12 keystore");
                break;
            case "JKS":
                jksfile =
                        validateFilePresent(
                                jksfile, "JKS keystore", "JKS keystore file is required");
                ks = KeyStore.getInstance("JKS");
                loadKeyStore(ks, jksfile, keystorePassword, "JKS keystore");
                break;
            case "SERVER":
                if (serverCertificateService == null) {
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.serverCertificateNotAvailable",
                            "Server certificate service is not available in this edition");
                }
                if (!serverCertificateService.isEnabled()) {
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.serverCertificateDisabled",
                            "Server certificate feature is disabled");
                }
                if (!serverCertificateService.hasServerCertificate()) {
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.serverCertificateNotFound", "No server certificate configured");
                }
                ks = serverCertificateService.getServerKeyStore();
                keystorePassword = serverCertificateService.getServerCertificatePassword();
                break;
            case "WINDOWS_STORE":
                hardwareKeyStoreService.assertLocalDesktop(httpRequest);
                ks = hardwareKeyStoreService.loadWindowsKeyStore();
                signingProvider = hardwareKeyStoreService.windowsProvider();
                // PIN is prompted by the Windows CSP / token middleware, not passed here.
                keystorePassword = password;
                break;
            case "MACOS_KEYCHAIN":
                hardwareKeyStoreService.assertLocalDesktop(httpRequest);
                ks = hardwareKeyStoreService.loadMacKeychain();
                signingProvider = hardwareKeyStoreService.macKeychainProvider();
                // macOS prompts for the card PIN or keychain access itself.
                keystorePassword = null;
                break;
            case "PKCS11":
                hardwareKeyStoreService.assertLocalDesktop(httpRequest);
                char[] pkcs11Pin = password != null ? password.toCharArray() : null;
                try {
                    pkcs11Session =
                            hardwareKeyStoreService.openPkcs11(
                                    request.getPkcs11LibraryPath(),
                                    request.getPkcs11Slot(),
                                    pkcs11Pin);
                } finally {
                    if (pkcs11Pin != null) {
                        java.util.Arrays.fill(pkcs11Pin, '\0');
                    }
                }
                ks = pkcs11Session.keyStore();
                signingProvider = pkcs11Session.provider();
                keystorePassword = password;
                break;
            default:
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidArgument",
                        "Invalid argument: {0}",
                        "certificate type: " + certType);
        }

        char[] pin = keystorePassword != null ? keystorePassword.toCharArray() : null;
        TempFile signedOut;
        PadesLevel achieved;
        try {
            String alias =
                    HardwareKeyStoreService.isHardwareSource(certType)
                            ? hardwareKeyStoreService.resolveSigningAlias(
                                    ks,
                                    request.getAlias(),
                                    certType,
                                    Boolean.TRUE.equals(request.getRequireToken()))
                            : request.getAlias();
            CreateSignature createSignature = new CreateSignature(ks, pin, alias, signingProvider);
            requireExpectedCertificate(createSignature, request.getExpectedCertificateSha256());
            PadesSignatureService.Attempt attempt =
                    padesSignatureService.configure(createSignature, profile);
            signedOut = tempFileManager.createManagedTempFile(".pdf");
            try {
                try (OutputStream os = new FileOutputStream(signedOut.getFile())) {
                    sign(
                            pdfDocumentFactory,
                            pdf,
                            os,
                            createSignature,
                            appearance,
                            signatureLogoStore,
                            profile);
                }
                if (PadesSignatureService.needsExtension(profile)) {
                    TempFile extended = tempFileManager.createManagedTempFile(".pdf");
                    try (TempFile signatureOnly = signedOut) {
                        signedOut = extended;
                        try (OutputStream os = new FileOutputStream(extended.getFile())) {
                            achieved =
                                    padesSignatureService.extend(
                                            signatureOnly.getPath(), os, profile, attempt);
                        }
                    }
                } else {
                    achieved = PadesSignatureService.signedLevel(attempt);
                }
            } catch (IOException | RuntimeException e) {
                signedOut.close();
                throw e;
            }
        } finally {
            // Clear the PIN copy and log out the token session once signing is done.
            if (pin != null) {
                java.util.Arrays.fill(pin, '\0');
            }
            if (pkcs11Session != null) {
                pkcs11Session.close();
            }
        }
        ResponseEntity<Resource> response =
                WebResponseUtils.pdfFileToWebResponse(
                        signedOut,
                        GeneralUtils.generateFilename(pdf.getOriginalFilename(), ".pdf"));
        return ResponseEntity.status(response.getStatusCode())
                .headers(response.getHeaders())
                .header(SIGNATURE_LEVEL_HEADER, achieved.label())
                .body(response.getBody());
    }

    private SignatureProfile signatureProfile(SignPDFWithCertRequest request) {
        int certification =
                request.getCertificationLevel() == null ? 0 : request.getCertificationLevel();
        if (certification < 0 || certification > 3) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "certificationLevel - use 0 (none), 1, 2 or 3");
        }
        try {
            return SignatureLevelPolicy.profile(
                    request.getSignatureLevel(),
                    request.getTsaUrl(),
                    certification,
                    applicationProperties.getSecurity().getSigning());
        } catch (IllegalArgumentException e) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "signatureLevel - " + e.getMessage());
        }
    }

    private MultipartFile validateFilePresent(
            MultipartFile file, String argumentName, String errorDescription) {
        if (file == null || file.isEmpty()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    argumentName + " - " + errorDescription);
        }
        return file;
    }

    // A wrong password surfaces as an IOException caused by UnrecoverableKeyException.
    private static void loadKeyStore(KeyStore ks, MultipartFile file, String password, String label)
            throws IOException, NoSuchAlgorithmException, CertificateException {
        try {
            byte[] keystore = file.getBytes();
            if (!KeystoreLimits.allows(keystore, password.toCharArray())) {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidArgument",
                        "Invalid argument: {0}",
                        label + " - unsupported encryption parameters");
            }
            ks.load(new ByteArrayInputStream(keystore), password.toCharArray());
        } catch (IOException e) {
            if (e.getCause() instanceof UnrecoverableKeyException) {
                throw wrongPassword(label);
            }
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    label + " - the file could not be read as a " + label);
        }
    }

    private static IllegalArgumentException wrongPassword(String label) {
        return ExceptionUtils.createIllegalArgumentException(
                "error.invalidArgument",
                "Invalid argument: {0}",
                "password - the " + label + " password is incorrect or missing");
    }

    private PrivateKey getPrivateKeyFromPEM(byte[] pemBytes, String password)
            throws IOException, OperatorCreationException, PKCSException {
        try (PEMParser pemParser =
                new PEMParser(new InputStreamReader(new ByteArrayInputStream(pemBytes)))) {
            Object pemObject = pemParser.readObject();
            JcaPEMKeyConverter converter = new JcaPEMKeyConverter().setProvider("BC");
            PrivateKeyInfo pkInfo;
            if (pemObject instanceof PKCS8EncryptedPrivateKeyInfo pkcs8EncryptedPrivateKeyInfo) {
                if (!hasSupportedEncryptionParameters(
                        pkcs8EncryptedPrivateKeyInfo.getEncryptionAlgorithm())) {
                    throw ExceptionUtils.createIllegalArgumentException(
                            "error.invalidArgument",
                            "Invalid argument: {0}",
                            "PEM private key - unsupported encryption parameters");
                }
                InputDecryptorProvider decProv =
                        new JceOpenSSLPKCS8DecryptorProviderBuilder()
                                .build(requirePemPassword(password));
                try {
                    pkInfo = pkcs8EncryptedPrivateKeyInfo.decryptPrivateKeyInfo(decProv);
                } catch (PKCSException e) {
                    throw wrongPassword("PEM private key");
                }
            } else if (pemObject instanceof PEMEncryptedKeyPair pemEncryptedKeyPair) {
                PEMDecryptorProvider decProv =
                        new JcePEMDecryptorProviderBuilder().build(requirePemPassword(password));
                try {
                    pkInfo = pemEncryptedKeyPair.decryptKeyPair(decProv).getPrivateKeyInfo();
                } catch (IOException e) {
                    throw wrongPassword("PEM private key");
                }
            } else if (pemObject instanceof PEMKeyPair pemKeyPair) {
                pkInfo = pemKeyPair.getPrivateKeyInfo();
            } else if (pemObject instanceof PrivateKeyInfo privateKeyInfo) {
                // Unencrypted PKCS#8 ("BEGIN PRIVATE KEY"), the usual openssl output.
                pkInfo = privateKeyInfo;
            } else {
                throw ExceptionUtils.createIllegalArgumentException(
                        "error.invalidArgument",
                        "Invalid argument: {0}",
                        "PEM private key - no private key found in the file");
            }
            return converter.getPrivateKey(pkInfo);
        }
    }

    private static boolean hasSupportedEncryptionParameters(AlgorithmIdentifier encryption) {
        ASN1Encodable parameters = encryption.getParameters();
        if (parameters == null) {
            return false;
        }
        try {
            if (PKCSObjectIdentifiers.id_PBES2.equals(encryption.getAlgorithm())) {
                return hasSupportedKeyDerivation(
                        PBES2Parameters.getInstance(parameters).getKeyDerivationFunc());
            }
            ASN1Sequence pbeParameters = ASN1Sequence.getInstance(parameters);
            return pbeParameters.size() == 2
                    && KeyDerivationLimits.allowsIterations(
                            ASN1Integer.getInstance(pbeParameters.getObjectAt(1)).getValue());
        } catch (RuntimeException e) {
            // BouncyCastle's ASN.1 parsers report malformed input with several unchecked types,
            // not only IllegalArgumentException.
            return false;
        }
    }

    private static boolean hasSupportedKeyDerivation(KeyDerivationFunc kdf) {
        ASN1Encodable parameters = kdf.getParameters();
        if (parameters == null) {
            return false;
        }
        if (PKCSObjectIdentifiers.id_PBKDF2.equals(kdf.getAlgorithm())) {
            PBKDF2Params pbkdf2 = PBKDF2Params.getInstance(parameters);
            return ALLOWED_PBKDF2_PRFS.contains(pbkdf2.getPrf().getAlgorithm())
                    && KeyDerivationLimits.allowsIterations(pbkdf2.getIterationCount());
        }
        if (MiscObjectIdentifiers.id_scrypt.equals(kdf.getAlgorithm())) {
            ScryptParams scrypt = ScryptParams.getInstance(parameters);
            return KeyDerivationLimits.allowsScrypt(
                    scrypt.getCostParameter(),
                    scrypt.getBlockSize(),
                    scrypt.getParallelizationParameter());
        }
        return false;
    }

    private static char[] requirePemPassword(String password) {
        if (password == null || password.isEmpty()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.invalidArgument",
                    "Invalid argument: {0}",
                    "PEM private key - the key is encrypted, so its password is required");
        }
        return password.toCharArray();
    }

    private Certificate getCertificateFromPEM(byte[] pemBytes)
            throws IOException, CertificateException {
        try (ByteArrayInputStream bis = new ByteArrayInputStream(pemBytes)) {
            return CertificateFactory.getInstance("X.509").generateCertificate(bis);
        }
    }

    public static class CreateSignature extends CreateSignatureBase {
        // Faint enough that the text over it stays easy to read.
        private static final float WATERMARK_OPACITY = 0.2f;

        private StampStyle stampStyle = StampStyle.defaults(null);
        private boolean showCertificateDetails;

        public CreateSignature(KeyStore keystore, char[] pin)
                throws KeyStoreException,
                        UnrecoverableKeyException,
                        NoSuchAlgorithmException,
                        IOException,
                        CertificateException {
            this(keystore, pin, null, null);
        }

        public CreateSignature(
                KeyStore keystore, char[] pin, String alias, Provider signingProvider)
                throws KeyStoreException,
                        UnrecoverableKeyException,
                        NoSuchAlgorithmException,
                        IOException,
                        CertificateException {
            super(keystore, pin, alias);
            setSigningProvider(signingProvider);
        }

        public void setStampStyle(StampStyle stampStyle) {
            this.stampStyle = stampStyle;
        }

        public void setShowCertificateDetails(boolean showCertificateDetails) {
            this.showCertificateDetails = showCertificateDetails;
        }

        String signerName() {
            X509Certificate cert = (X509Certificate) getCertificateChain()[0];
            return DistinguishedNames.commonName(cert.getSubjectX500Principal());
        }

        public InputStream createVisibleSignature(
                PDDocument srcDoc,
                PDSignature signature,
                SignatureStampPlacement placement,
                Boolean showLogo)
                throws IOException {
            // modified from org.apache.pdfbox.examples.signature.CreateVisibleSignature2
            try (PDDocument doc = new PDDocument()) {
                PDPage page = new PDPage(srcDoc.getPage(placement.pageIndex()).getMediaBox());
                doc.addPage(page);
                PDAcroForm acroForm = new PDAcroForm(doc);
                doc.getDocumentCatalog().setAcroForm(acroForm);
                PDSignatureField signatureField = new PDSignatureField(acroForm);
                PDAnnotationWidget widget = signatureField.getWidgets().getFirst();
                List<PDField> acroFormFields = acroForm.getFields();
                acroForm.setSignaturesExist(true);
                acroForm.setAppendOnly(true);
                acroForm.getCOSObject().setDirect(true);
                acroFormFields.add(signatureField);

                widget.setRectangle(placement.rectangle());

                // from PDVisualSigBuilder.createHolderForm()
                PDStream stream = new PDStream(doc);
                PDFormXObject form = new PDFormXObject(stream);
                PDResources res = new PDResources();
                form.setResources(res);
                form.setFormType(1);
                float width = placement.visibleWidth();
                float height = placement.visibleHeight();
                form.setBBox(new PDRectangle(width, height));
                // The appearance is drawn upright in a box the reader's size, then turned back by
                // the page's /Rotate so it reads upright once the viewer rotates the page.
                if (placement.rotation() != 0) {
                    form.setMatrix(
                            AffineTransform.getQuadrantRotateInstance(placement.rotation() / 90));
                }
                SignatureTextWriter text = new SignatureTextWriter(doc);

                // from PDVisualSigBuilder.createAppearanceDictionary()
                PDAppearanceDictionary appearance = new PDAppearanceDictionary();
                appearance.getCOSObject().setDirect(true);
                PDAppearanceStream appearanceStream = new PDAppearanceStream(form.getCOSObject());
                appearance.setNormalAppearance(appearanceStream);
                widget.setAppearance(appearance);

                try (PDPageContentStream cs = new PDPageContentStream(doc, appearanceStream)) {
                    if (Boolean.TRUE.equals(showLogo) && stampStyle.watermark() != null) {
                        PDImageXObject mark =
                                PDImageXObject.createFromByteArray(
                                        doc, stampStyle.watermark(), "watermark");
                        drawWatermark(
                                cs,
                                mark,
                                StampLayout.watermark(
                                        width, height, (float) mark.getWidth() / mark.getHeight()));
                    }
                    PDImageXObject image =
                            stampStyle.graphic() == StampStyle.Graphic.IMAGE
                                    ? PDImageXObject.createFromByteArray(
                                            doc, stampStyle.image(), "signature")
                                    : null;
                    String name =
                            StringUtils.isNotBlank(signature.getName())
                                    ? signature.getName().strip()
                                    : signerName();
                    StampLayout layout =
                            StampLayout.of(
                                    width,
                                    height,
                                    stampStyle.graphic() == StampStyle.Graphic.NAME
                                            ? printable(name)
                                            : null,
                                    image == null
                                            ? 0
                                            : (float) image.getWidth() / image.getHeight(),
                                    detailLines(signature, name),
                                    line -> widthAtSizeOne(text, line));
                    if (image != null) {
                        StampLayout.Rect area = layout.logo();
                        cs.drawImage(image, area.x(), area.y(), area.width(), area.height());
                    }

                    cs.beginText();
                    cs.setNonStrokingColor(Color.black);
                    if (layout.name() != null) {
                        showBlock(cs, text, layout.name());
                    }
                    showBlock(cs, text, layout.details());
                    cs.endText();
                }

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                doc.save(baos);
                return new ByteArrayInputStream(baos.toByteArray());
            }
        }

        private List<String> detailLines(PDSignature signature, String name) {
            List<String> lines = new ArrayList<>();
            lines.add(printable(stampStyle.signedBy(name)));
            if (showCertificateDetails) {
                X509Certificate cert = (X509Certificate) getCertificateChain()[0];
                lines.add(
                        printable(
                                "DN: "
                                        + DistinguishedNames.readable(
                                                cert.getSubjectX500Principal())));
            }
            List<String> reason = sentences(textLines(signature.getReason()));
            for (int index = 0; index < reason.size(); index++) {
                lines.add(index == 0 ? stampStyle.reason(reason.get(index)) : reason.get(index));
            }
            List<String> location = textLines(signature.getLocation());
            if (!location.isEmpty()) {
                lines.add(stampStyle.location(String.join(" ", location)));
            }
            lines.add(stampStyle.date(signature.getSignDate()));
            return lines;
        }

        // A new sentence starts a new line, so a reason of several sentences reads as a list
        // instead of trailing on. A capital must follow, which keeps "e.g. this" together.
        private static final Pattern SENTENCE_END = Pattern.compile("(?<=[.!?])\\s+(?=\\p{Lu})");

        static List<String> sentences(List<String> lines) {
            List<String> split = new ArrayList<>();
            for (String line : lines) {
                split.addAll(List.of(SENTENCE_END.split(line)));
            }
            return split;
        }

        private static List<String> textLines(String value) {
            List<String> lines = new ArrayList<>();
            if (StringUtils.isNotBlank(value)) {
                for (String line : value.split("\\R")) {
                    if (StringUtils.isNotBlank(line)) {
                        lines.add(printable(line.strip()));
                    }
                }
            }
            return lines;
        }

        private static void drawWatermark(
                PDPageContentStream cs, PDImageXObject img, StampLayout.Rect area)
                throws IOException {
            cs.saveGraphicsState();
            PDExtendedGraphicsState faded = new PDExtendedGraphicsState();
            faded.setNonStrokingAlphaConstant(WATERMARK_OPACITY);
            cs.setGraphicsStateParameters(faded);
            cs.drawImage(img, area.x(), area.y(), area.width(), area.height());
            cs.restoreGraphicsState();
        }

        private static void showBlock(
                PDPageContentStream cs, SignatureTextWriter text, StampLayout.TextBlock block)
                throws IOException {
            for (int index = 0; index < block.lines().size(); index++) {
                cs.setTextMatrix(
                        Matrix.getTranslateInstance(
                                block.lefts().get(index), block.baselines().get(index)));
                text.showText(cs, block.lines().get(index), block.fontSize());
            }
        }

        private static String printable(String line) {
            return line.replaceAll("\\p{Cc}", " ");
        }

        private static double widthAtSizeOne(SignatureTextWriter text, String line) {
            try {
                return text.width(line, 1);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
    }
}
