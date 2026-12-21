package stirling.software.SPDF.controller.api.security;

import java.beans.PropertyEditorSupport;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.PKIXCertPathBuilderResult;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Date;
import java.util.List;

import javax.security.auth.x500.X500Principal;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.bouncycastle.asn1.ASN1Encodable;
import org.bouncycastle.asn1.ASN1String;
import org.bouncycastle.asn1.x500.AttributeTypeAndValue;
import org.bouncycastle.asn1.x500.RDN;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x500.style.BCStyle;
import org.bouncycastle.asn1.x500.style.IETFUtils;
import org.bouncycastle.cert.X509CertificateHolder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cms.CMSProcessable;
import org.bouncycastle.cms.CMSProcessableByteArray;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.cms.SignerInformationStore;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.operator.jcajce.JcaDigestCalculatorProviderBuilder;
import org.bouncycastle.tsp.TimeStampToken;
import org.bouncycastle.tsp.TimeStampTokenInfo;
import org.bouncycastle.util.Store;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.InitBinder;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.multipart.MultipartFile;

import io.swagger.v3.oas.annotations.Operation;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.config.swagger.JsonDataResponse;
import stirling.software.SPDF.model.api.security.SignatureValidationRequest;
import stirling.software.SPDF.model.api.security.SignatureValidationResult;
import stirling.software.SPDF.pdf.signature.CertificationInspector;
import stirling.software.SPDF.pdf.signature.LongTermValidationInspector;
import stirling.software.SPDF.service.CertificateValidationService;
import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.api.SecurityApi;
import stirling.software.common.enumeration.ResourceWeight;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.service.CustomPDFDocumentFactory;
import stirling.software.common.util.ExceptionUtils;

@Slf4j
@SecurityApi
@RequiredArgsConstructor
public class ValidateSignatureController {

    private final CustomPDFDocumentFactory pdfDocumentFactory;
    private final CertificateValidationService certValidationService;

    /** PDF sub-filter identifying an RFC 3161 document timestamp (PAdES-LTV). */
    private static final String SUBFILTER_RFC3161 = "ETSI.RFC3161";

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

    @JsonDataResponse
    @ToolIO(produces = ToolFormat.JSON)
    @Operation(
            summary = "Validate PDF Digital Signature",
            description =
                    "Validates the digital signatures in a PDF file using PKIX path building and"
                            + " time-of-signing semantics. Supports custom trust anchors.")
    @AutoJobPostMapping(
            value = "/validate-signature",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            resourceWeight = ResourceWeight.MEDIUM_WEIGHT)
    public ResponseEntity<List<SignatureValidationResult>> validateSignature(
            @ModelAttribute SignatureValidationRequest request) throws IOException {
        List<SignatureValidationResult> results = new ArrayList<>();
        MultipartFile file = request.getFileInput();

        // Load custom certificate if provided
        X509Certificate customCert = null;
        if (request.getCertFile() != null && !request.getCertFile().isEmpty()) {
            try (ByteArrayInputStream certStream =
                    new ByteArrayInputStream(request.getCertFile().getBytes())) {
                CertificateFactory cf = CertificateFactory.getInstance("X.509");
                customCert = (X509Certificate) cf.generateCertificate(certStream);
            } catch (CertificateException e) {
                throw ExceptionUtils.createRuntimeException(
                        "error.invalidFormat",
                        "Invalid {0} format: {1}",
                        e,
                        "certificate file",
                        e.getMessage());
            }
        }

        try (InputStream in = file.getInputStream();
                PDDocument document = pdfDocumentFactory.load(in)) {
            List<PDSignature> signatures = document.getSignatureDictionaries();

            // Detect content appended outside every signature's ByteRange (added after signing). A
            // properly signed document has its last signature cover all the way to EOF; if the
            // furthest any signature reaches stops short of the file length, the tail is unsigned.
            // Taking the max across all signatures avoids false positives on legitimately
            // multi-signed PDFs, where an earlier signature intentionally omits later revisions.
            long fileLength = file.getSize();
            long maxCovered = 0;
            for (PDSignature sig : signatures) {
                int[] byteRange = sig.getByteRange();
                if (byteRange != null && byteRange.length == 4) {
                    long end = (long) byteRange[2] + byteRange[3];
                    if (end > maxCovered) {
                        maxCovered = end;
                    }
                }
            }
            byte[] pdf = signatures.isEmpty() ? null : readAll(file);
            boolean documentCovered =
                    maxCovered <= 0
                            || maxCovered >= fileLength
                            || onlyValidationDataAfter(pdf, document, maxCovered);

            for (PDSignature sig : signatures) {
                SignatureValidationResult result = new SignatureValidationResult();
                result.setCoversEntireDocument(documentCovered);
                describeLongTermState(result, pdf, document, sig);

                try {
                    // Opened one after the other: an S3 stream left unread while the other is
                    // consumed can be aborted by the SDK's idle timeout.
                    byte[] signedContent;
                    try (InputStream signedIn = file.getInputStream()) {
                        signedContent = sig.getSignedContent(signedIn);
                    }
                    byte[] signatureBytes;
                    try (InputStream contentsIn = file.getInputStream()) {
                        signatureBytes = sig.getContents(contentsIn);
                    }

                    // An RFC 3161 document timestamp (PAdES-LTV) carries its signed content
                    // *inside* the CMS - a TSTInfo - rather than being detached over the document.
                    // Building it as detached digests the ByteRange against an attribute that
                    // covers the TSTInfo, which can never match.
                    boolean isDocTimeStamp = SUBFILTER_RFC3161.equals(sig.getSubFilter());
                    CMSSignedData signedData;
                    // Parse from a stream: /Contents is zero-padded to its reserved length and the
                    // byte[] constructors reject those trailing bytes since BC 1.85.
                    if (isDocTimeStamp) {
                        signedData = new CMSSignedData(new ByteArrayInputStream(signatureBytes));
                    } else {
                        CMSProcessable content = new CMSProcessableByteArray(signedContent);
                        signedData =
                                new CMSSignedData(
                                        content, new ByteArrayInputStream(signatureBytes));
                    }

                    // What actually binds a timestamp to this document: the TSTInfo's message
                    // imprint must equal the digest of the signed byte range. Without this check a
                    // valid timestamp token for some *other* document would verify happily here.
                    Date timeStampGenTime = null;
                    if (isDocTimeStamp) {
                        TimeStampToken token = new TimeStampToken(signedData);
                        TimeStampTokenInfo info = token.getTimeStampInfo();
                        timeStampGenTime = info.getGenTime();
                        if (!timestampCoversContent(info, signedContent)) {
                            result.setValid(false);
                            result.setErrorMessage(
                                    "Timestamp message imprint does not match the document");
                            results.add(result);
                            continue;
                        }
                    }

                    Store<X509CertificateHolder> certStore = signedData.getCertificates();
                    SignerInformationStore signerStore = signedData.getSignerInfos();

                    for (SignerInformation signerInfo : signerStore.getSigners()) {
                        X509CertificateHolder certHolder =
                                (X509CertificateHolder)
                                        certStore.getMatches(signerInfo.getSID()).iterator().next();
                        X509Certificate signerCert =
                                new JcaX509CertificateConverter().getCertificate(certHolder);

                        // Extract intermediate certificates from CMS
                        Collection<X509Certificate> intermediates =
                                certValidationService.extractIntermediateCertificates(
                                        certStore, signerCert);

                        // Log what we found
                        log.debug(
                                "Found {} intermediate certificates in CMS signature",
                                intermediates.size());
                        for (X509Certificate inter : intermediates) {
                            log.debug(
                                    "  → Intermediate: {}",
                                    inter.getSubjectX500Principal().getName());
                            log.debug(
                                    "    Issuer DN: {}", inter.getIssuerX500Principal().getName());
                        }

                        // Determine validation time (TSA timestamp or signingTime, or current)
                        CertificateValidationService.ValidationTime validationTimeResult =
                                certValidationService.extractValidationTime(signerInfo);
                        Date validationTime;
                        if (timeStampGenTime != null) {
                            // The TSA's own asserted time is the authoritative one here, and is
                            // exactly what makes the signature verifiable after the cert expires.
                            validationTime = timeStampGenTime;
                            // Distinct from "timestamp", which CertificateValidationService already
                            // uses for a signature countersigned by a TSA. Both are RFC 3161, but
                            // one attests a signature and the other attests the whole document.
                            result.setValidationTimeSource("document-timestamp");
                        } else if (validationTimeResult == null) {
                            validationTime = new Date();
                            result.setValidationTimeSource("current");
                        } else {
                            validationTime = validationTimeResult.date;
                            result.setValidationTimeSource(validationTimeResult.source);
                        }

                        // Verify cryptographic signature
                        boolean cmsValid =
                                signerInfo.verify(
                                        new JcaSimpleSignerInfoVerifierBuilder().build(signerCert));
                        result.setValid(cmsValid);

                        // Build and validate certificate path
                        boolean chainValid = false;
                        boolean trustValid = false;
                        try {
                            PKIXCertPathBuilderResult pathResult =
                                    certValidationService.buildAndValidatePath(
                                            signerCert, intermediates, customCert, validationTime);
                            chainValid = true;
                            trustValid = true; // Path ends at trust anchor
                            result.setCertPathLength(
                                    pathResult.getCertPath().getCertificates().size());
                        } catch (Exception e) {
                            String errorMsg = e.getMessage();
                            result.setChainValidationError(errorMsg);
                            chainValid = false;
                            trustValid = false;
                            // Log the full error for debugging
                            log.warn(
                                    "Certificate path validation failed for {}: {}",
                                    signerCert.getSubjectX500Principal().getName(),
                                    errorMsg);
                            log.debug("Full stack trace:", e);
                        }
                        result.setChainValid(chainValid);
                        result.setTrustValid(trustValid);

                        // Check validity at validation time
                        boolean outside =
                                certValidationService.isOutsideValidityPeriod(
                                        signerCert, validationTime);
                        result.setNotExpired(!outside);

                        // Revocation status determination
                        boolean revocationEnabled = certValidationService.isRevocationEnabled();
                        result.setRevocationChecked(revocationEnabled);

                        if (!revocationEnabled) {
                            result.setRevocationStatus("not-checked");
                        } else if (chainValid && trustValid) {
                            // Path building succeeded with revocation enabled = no revocation found
                            result.setRevocationStatus("good");
                        } else if (result.getChainValidationError() != null
                                && result.getChainValidationError()
                                        .toLowerCase()
                                        .contains("revocation")) {
                            // Check if failure was revocation-related
                            if (result.getChainValidationError()
                                    .toLowerCase()
                                    .contains("unable to check")) {
                                result.setRevocationStatus("soft-fail");
                            } else {
                                result.setRevocationStatus("revoked");
                            }
                        } else {
                            result.setRevocationStatus("unknown");
                        }

                        // Set basic signature info
                        result.setSignerName(signerName(sig.getName(), signerCert));
                        // A DocTimeStamp has no /M entry; its date is the TSA's genTime.
                        result.setSignatureDate(
                                timeStampGenTime != null
                                        ? timeStampGenTime.toString()
                                        : sig.getSignDate() != null
                                                ? sig.getSignDate().getTime().toString()
                                                : null);
                        result.setReason(sig.getReason());
                        result.setLocation(sig.getLocation());

                        // Set certificate details (from signer cert)
                        result.setIssuerDN(signerCert.getIssuerX500Principal().getName());
                        result.setSubjectDN(signerCert.getSubjectX500Principal().getName());
                        result.setSerialNumber(
                                signerCert.getSerialNumber().toString(16)); // Hex format
                        result.setValidFrom(signerCert.getNotBefore().toString());
                        result.setValidUntil(signerCert.getNotAfter().toString());
                        result.setSignatureAlgorithm(signerCert.getSigAlgName());

                        // Get key size (if possible)
                        try {
                            result.setKeySize(
                                    ((RSAPublicKey) signerCert.getPublicKey())
                                            .getModulus()
                                            .bitLength());
                        } catch (Exception e) {
                            // If not RSA or error, set to 0
                            result.setKeySize(0);
                        }

                        result.setVersion(String.valueOf(signerCert.getVersion()));

                        // Set key usage
                        List<String> keyUsages = new ArrayList<>();
                        boolean[] keyUsageFlags = signerCert.getKeyUsage();
                        if (keyUsageFlags != null) {
                            String[] keyUsageLabels = {
                                "Digital Signature",
                                "Non-Repudiation",
                                "Key Encipherment",
                                "Data Encipherment",
                                "Key Agreement",
                                "Certificate Signing",
                                "CRL Signing",
                                "Encipher Only",
                                "Decipher Only"
                            };
                            for (int i = 0; i < keyUsageFlags.length; i++) {
                                if (keyUsageFlags[i]) {
                                    keyUsages.add(keyUsageLabels[i]);
                                }
                            }
                        }
                        result.setKeyUsages(keyUsages);

                        // Check if self-signed (properly)
                        result.setSelfSigned(certValidationService.isSelfSigned(signerCert));
                    }
                } catch (Exception e) {
                    result.setValid(false);
                    result.setErrorMessage("Signature validation failed: " + e.getMessage());
                }

                results.add(result);
            }
        }

        return ResponseEntity.ok(results);
    }

    // A B-LT signature is followed by the revision that adds its DSS, which is not unsigned
    // content.
    private static boolean onlyValidationDataAfter(
            byte[] pdf, PDDocument document, long signedLength) {
        try {
            return CertificationInspector.onlyValidationDataAfter(pdf, document, signedLength);
        } catch (Exception e) {
            log.warn("Could not read the revisions after the last signature: {}", e.getMessage());
            return false;
        }
    }

    private static byte[] readAll(MultipartFile file) throws IOException {
        try (InputStream in = file.getInputStream()) {
            return in.readAllBytes();
        }
    }

    // Reported alongside the cryptographic checks, never instead of them: a file this cannot read
    // still gets its signature validated.
    private static void describeLongTermState(
            SignatureValidationResult result, byte[] pdf, PDDocument document, PDSignature sig) {
        try {
            LongTermValidationInspector.Report report =
                    LongTermValidationInspector.inspect(pdf, document, sig);
            result.setPadesLevel(report.padesLevel());
            result.setDssPresent(report.dssPresent());
            result.setOfflineEvidenceComplete(report.evidenceComplete());
            result.setOfflineEvidence(report.evidence());
            if (report.timestampAuthority() != null) {
                result.setTimestampAuthority(signerName(null, report.timestampAuthority()));
            }
            if (report.timestampTime() != null) {
                result.setTimestampTime(report.timestampTime().toInstant().toString());
            }
        } catch (Exception e) {
            log.warn("Could not read the long-term validation data: {}", e.getMessage());
        }
        try {
            CertificationInspector.Certification certification =
                    CertificationInspector.inspect(pdf, document, sig);
            result.setCertifying(certification.certifying());
            result.setCertificationLevel(certification.level());
            result.setCertificationViolations(certification.violations());
        } catch (Exception e) {
            log.warn("Could not compare revisions against the certification: {}", e.getMessage());
        }
    }

    /**
     * True when the timestamp token was issued over exactly these bytes.
     *
     * <p>The digest algorithm is taken from the token rather than assumed, because a TSA chooses it
     * - assuming SHA-256 would silently fail against any TSA that uses something else.
     */
    private static boolean timestampCoversContent(TimeStampTokenInfo info, byte[] signedContent)
            throws Exception {
        org.bouncycastle.operator.DigestCalculator digest =
                new JcaDigestCalculatorProviderBuilder().build().get(info.getHashAlgorithm());
        try (java.io.OutputStream out = digest.getOutputStream()) {
            out.write(signedContent);
        }
        return java.util.Arrays.equals(digest.getDigest(), info.getMessageImprintDigest());
    }

    // ISO 32000-1 12.8.1: /Name is only for when the certificate cannot name the signer, so most
    // signatures leave it out and the certificate's common name is the signer.
    static String signerName(String signatureName, X509Certificate signerCert) {
        if (signatureName != null && !signatureName.isBlank()) {
            return signatureName;
        }
        X500Principal subject = signerCert.getSubjectX500Principal();
        for (RDN rdn : X500Name.getInstance(subject.getEncoded()).getRDNs()) {
            for (AttributeTypeAndValue attribute : rdn.getTypesAndValues()) {
                if (BCStyle.CN.equals(attribute.getType())) {
                    ASN1Encodable value = attribute.getValue();
                    return value instanceof ASN1String text
                            ? text.getString()
                            : IETFUtils.valueToString(value);
                }
            }
        }
        return subject.getName();
    }
}
