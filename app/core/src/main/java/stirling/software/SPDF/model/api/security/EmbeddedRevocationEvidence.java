package stirling.software.SPDF.model.api.security;

/**
 * Revocation evidence a PDF carries in its Document Security Store for one certificate.
 *
 * @param role signer, ca, timestamp or responder
 * @param status ocsp or crl when that evidence shows the certificate good; revoked; self-signed for
 *     a root, which needs none; missing when no usable evidence is embedded; issuer-missing when
 *     the issuing certificate is not in the file, so no evidence can be checked
 */
public record EmbeddedRevocationEvidence(String subjectDN, String role, String status) {}
