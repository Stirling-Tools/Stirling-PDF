package stirling.software.SPDF.pdf.signature;

import java.io.ByteArrayInputStream;
import java.security.cert.CertificateFactory;
import java.security.cert.X509CRL;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.Date;
import java.util.List;

import org.bouncycastle.asn1.x509.KeyPurposeId;
import org.bouncycastle.cert.X509CertificateHolder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509CertificateHolder;
import org.bouncycastle.cert.ocsp.BasicOCSPResp;
import org.bouncycastle.cert.ocsp.OCSPResp;
import org.bouncycastle.cert.ocsp.RevokedStatus;
import org.bouncycastle.cert.ocsp.SingleResp;
import org.bouncycastle.operator.ContentVerifierProvider;
import org.bouncycastle.operator.jcajce.JcaContentVerifierProviderBuilder;
import org.bouncycastle.operator.jcajce.JcaDigestCalculatorProviderBuilder;

/**
 * Decides whether a fetched OCSP response or CRL is usable evidence for one certificate (RFC 6960,
 * RFC 5280): issued for that certificate by its issuer or the issuer's delegated OCSP responder,
 * signed by it, and current. A response that is merely parseable is not evidence: embedding a stale
 * or foreign one would report B-LT for a signature that validators cannot check offline.
 *
 * <p>Indirect and delta CRLs are not understood and count as unusable.
 */
final class RevocationEvidence {

    private static final Duration CLOCK_SKEW = Duration.ofMinutes(5);

    enum Status {
        GOOD,
        REVOKED,
        UNUSABLE
    }

    record Verdict(Status status, String reason) {
        static Verdict good() {
            return new Verdict(Status.GOOD, null);
        }

        static Verdict revoked() {
            return new Verdict(Status.REVOKED, "revoked");
        }

        static Verdict unusable(String reason) {
            return new Verdict(Status.UNUSABLE, reason);
        }
    }

    private RevocationEvidence() {}

    static Verdict ocsp(byte[] body, X509Certificate cert, X509Certificate issuer, Date now) {
        try {
            OCSPResp response = new OCSPResp(body);
            if (response.getStatus() != OCSPResp.SUCCESSFUL
                    || !(response.getResponseObject() instanceof BasicOCSPResp basic)) {
                return Verdict.unusable("OCSP responder returned an error");
            }
            SingleResp single = matching(basic, cert, issuer);
            if (single == null) {
                return Verdict.unusable("OCSP response is for another certificate");
            }
            if (!signedByIssuerOrDelegate(basic, issuer, now)) {
                return Verdict.unusable("OCSP response is not signed by the certificate's issuer");
            }
            if (!current(single.getThisUpdate(), single.getNextUpdate(), now)) {
                return Verdict.unusable("OCSP response is out of date");
            }
            Object status = single.getCertStatus();
            if (status == null) {
                return Verdict.good();
            }
            return status instanceof RevokedStatus
                    ? Verdict.revoked()
                    : Verdict.unusable("OCSP responder does not know the certificate");
        } catch (Exception e) {
            return Verdict.unusable("OCSP response is unreadable");
        }
    }

    static Verdict crl(byte[] body, X509Certificate cert, X509Certificate issuer, Date now) {
        X509CRL crl;
        try {
            crl =
                    (X509CRL)
                            CertificateFactory.getInstance("X.509")
                                    .generateCRL(new ByteArrayInputStream(body));
        } catch (Exception e) {
            return Verdict.unusable("CRL is unreadable");
        }
        if (!crl.getIssuerX500Principal().equals(cert.getIssuerX500Principal())) {
            return Verdict.unusable("CRL is from another issuer");
        }
        try {
            crl.verify(issuer.getPublicKey());
        } catch (Exception e) {
            return Verdict.unusable("CRL is not signed by the certificate's issuer");
        }
        if (!current(crl.getThisUpdate(), crl.getNextUpdate(), now)) {
            return Verdict.unusable("CRL is out of date");
        }
        return crl.isRevoked(cert) ? Verdict.revoked() : Verdict.good();
    }

    private static SingleResp matching(
            BasicOCSPResp basic, X509Certificate cert, X509Certificate issuer) throws Exception {
        X509CertificateHolder issuerHolder = new JcaX509CertificateHolder(issuer);
        var digests = new JcaDigestCalculatorProviderBuilder().build();
        for (SingleResp single : basic.getResponses()) {
            if (single.getCertID().getSerialNumber().equals(cert.getSerialNumber())
                    && single.getCertID().matchesIssuer(issuerHolder, digests)) {
                return single;
            }
        }
        return null;
    }

    private static boolean signedByIssuerOrDelegate(
            BasicOCSPResp basic, X509Certificate issuer, Date now) {
        if (verifies(basic, verifier(issuer))) {
            return true;
        }
        for (X509CertificateHolder holder : basic.getCerts()) {
            try {
                X509Certificate responder =
                        new JcaX509CertificateConverter().getCertificate(holder);
                List<String> usages = responder.getExtendedKeyUsage();
                if (usages == null
                        || !usages.contains(KeyPurposeId.id_kp_OCSPSigning.getId())
                        || !responder
                                .getIssuerX500Principal()
                                .equals(issuer.getSubjectX500Principal())) {
                    continue;
                }
                responder.verify(issuer.getPublicKey());
                responder.checkValidity(now);
                if (verifies(basic, verifier(responder))) {
                    return true;
                }
            } catch (Exception e) {
                // Not this certificate: try the next one the response carries.
            }
        }
        return false;
    }

    private static ContentVerifierProvider verifier(X509Certificate cert) {
        try {
            return new JcaContentVerifierProviderBuilder().build(cert);
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean verifies(BasicOCSPResp basic, ContentVerifierProvider verifier) {
        try {
            return verifier != null && basic.isSignatureValid(verifier);
        } catch (Exception e) {
            return false;
        }
    }

    // A missing nextUpdate means newer information may be available at any time (RFC 6960 4.2.2.1),
    // so the response is current from thisUpdate on.
    private static boolean current(Date thisUpdate, Date nextUpdate, Date now) {
        long skew = CLOCK_SKEW.toMillis();
        if (thisUpdate == null || thisUpdate.getTime() > now.getTime() + skew) {
            return false;
        }
        return nextUpdate == null || nextUpdate.getTime() >= now.getTime() - skew;
    }
}
