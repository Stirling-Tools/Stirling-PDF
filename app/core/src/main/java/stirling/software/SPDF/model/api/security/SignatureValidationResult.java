package stirling.software.SPDF.model.api.security;

import java.util.ArrayList;
import java.util.List;

import lombok.Data;

@Data
public class SignatureValidationResult {
    // Cryptographic signature validation
    private boolean valid;

    // Certificate chain validation
    private boolean chainValid;
    private boolean trustValid;
    private String chainValidationError;
    private int certPathLength;

    // Time validation
    private boolean notExpired;

    // Whether the document's signatures cover all of its bytes. False when content was appended
    // outside every signature's ByteRange (i.e. added after signing), which the signature can't
    // attest to even though the signed bytes themselves remain cryptographically intact.
    private boolean coversEntireDocument = true;

    // Revocation validation
    private boolean revocationChecked; // true if PKIX revocation was enabled
    private String revocationStatus; // "not-checked" | "good" | "revoked" | "soft-fail" | "unknown"

    private String validationTimeSource; // "current", "signing-time", or "timestamp"

    // Signature metadata
    private String signerName;
    private String signatureDate;
    private String reason;
    private String location;
    private String errorMessage;

    // Certificate details
    private String issuerDN; // Certificate issuer's Distinguished Name
    private String subjectDN; // Certificate subject's Distinguished Name
    private String serialNumber; // Certificate serial number
    private String validFrom; // Certificate validity start date
    private String validUntil; // Certificate validity end date
    private String signatureAlgorithm; // Algorithm used for signing
    private int keySize; // Key size in bits
    private String version; // Certificate version
    private List<String> keyUsages; // List of key usage purposes
    private boolean isSelfSigned; // Whether the certificate is self-signed

    // ETSI EN 319 142-1 label (B-B, B-T, B-LT, B-LTA); null for a document timestamp or a signature
    // whose subfilter is not ETSI.CAdES.detached.
    private String padesLevel;

    private boolean certifying;
    // DocMDP /P: 1 no changes, 2 form filling and signing, 3 also annotations; null unless
    // certifying.
    private Integer certificationLevel;
    // What later revisions changed beyond certificationLevel; empty when within it. Codes: pages,
    // page-content, annotations, form-fields, signatures, document.
    private List<String> certificationViolations = new ArrayList<>();

    // Common name of the TSA behind a verified signature timestamp, or of a document timestamp;
    // null when the signature has neither.
    private String timestampAuthority;
    // The TSA's genTime as an ISO-8601 instant: unlike signatureDate, not the signer's own claim.
    private String timestampTime;

    private boolean dssPresent;
    // True when the file alone holds an issuer and current OCSP or CRL evidence for every
    // certificate this signature and its timestamp rely on.
    private boolean offlineEvidenceComplete;
    private List<EmbeddedRevocationEvidence> offlineEvidence = new ArrayList<>();
}
