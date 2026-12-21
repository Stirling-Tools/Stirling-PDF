package stirling.software.SPDF.pdf.signature;

import java.io.ByteArrayInputStream;
import java.security.cert.CertificateFactory;
import java.security.cert.X509CRL;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.Date;
import java.util.List;
import java.util.Set;

import org.bouncycastle.asn1.ASN1OctetString;
import org.bouncycastle.asn1.x509.DistributionPointName;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.GeneralName;
import org.bouncycastle.asn1.x509.GeneralNames;
import org.bouncycastle.asn1.x509.IssuingDistributionPoint;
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
 * <p>Indirect, delta and partial-scope CRLs are not understood and count as unusable.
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
        String gap = scopeGap(crl, cert);
        if (gap != null) {
            return Verdict.unusable(gap);
        }
        return crl.isRevoked(cert) ? Verdict.revoked() : Verdict.good();
    }

    // A CRL that is a delta, or whose scope is narrowed to some reasons, certificate types or
    // another distribution point by its own issuing distribution point or by the certificate's
    // distribution points, can omit a revoked certificate, so its silence is not evidence the
    // certificate is good (RFC 5280 5.2.4, 5.2.5, 6.3.3).
    private static String scopeGap(X509CRL crl, X509Certificate cert) {
        if (crl.getExtensionValue(Extension.deltaCRLIndicator.getId()) != null) {
            return "CRL is a delta CRL, which only lists changes since its base CRL";
        }
        if (onlyPartialDistributionPoints(cert)) {
            return "the certificate's CRL distribution points cover only some revocation reasons";
        }
        Set<String> critical = crl.getCriticalExtensionOIDs();
        if (critical != null) {
            for (String oid : critical) {
                if (!oid.equals(Extension.issuingDistributionPoint.getId())) {
                    return "CRL has a critical extension this server does not understand";
                }
            }
        }
        byte[] encoded = crl.getExtensionValue(Extension.issuingDistributionPoint.getId());
        if (encoded == null) {
            return null;
        }
        IssuingDistributionPoint point;
        try {
            point =
                    IssuingDistributionPoint.getInstance(
                            ASN1OctetString.getInstance(encoded).getOctets());
        } catch (Exception e) {
            return "CRL scope is unreadable";
        }
        boolean authority = cert.getBasicConstraints() != -1;
        if (point.isIndirectCRL()) {
            return "CRL is an indirect CRL";
        }
        if (point.getOnlySomeReasons() != null) {
            return "CRL covers only some revocation reasons";
        }
        if (point.onlyContainsAttributeCerts()
                || (point.onlyContainsCACerts() && !authority)
                || (point.onlyContainsUserCerts() && authority)) {
            return "CRL does not cover this kind of certificate";
        }
        DistributionPointName name = point.getDistributionPoint();
        if (name != null && !coversDistributionPoint(name, cert)) {
            return "CRL is for another distribution point";
        }
        return null;
    }

    private static boolean onlyPartialDistributionPoints(X509Certificate cert) {
        try {
            return !HttpRevocationSource.declaredDistributionPoints(cert).isEmpty()
                    && HttpRevocationSource.distributionPoints(cert).isEmpty();
        } catch (Exception e) {
            return true;
        }
    }

    private static boolean coversDistributionPoint(
            DistributionPointName name, X509Certificate cert) {
        if (name.getType() != DistributionPointName.FULL_NAME) {
            return false;
        }
        try {
            List<String> published = HttpRevocationSource.distributionPoints(cert);
            for (GeneralName general : GeneralNames.getInstance(name.getName()).getNames()) {
                if (general.getTagNo() == GeneralName.uniformResourceIdentifier
                        && published.contains(general.getName().toString())) {
                    return true;
                }
            }
        } catch (Exception e) {
            return false;
        }
        return false;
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
