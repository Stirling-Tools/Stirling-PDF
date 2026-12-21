package stirling.software.SPDF.pdf.signature;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509CRL;
import java.security.cert.X509Certificate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Date;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSObject;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.bouncycastle.asn1.ocsp.OCSPObjectIdentifiers;
import org.bouncycastle.cert.X509CertificateHolder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.ocsp.BasicOCSPResp;
import org.bouncycastle.cert.ocsp.OCSPResp;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.operator.DigestCalculator;
import org.bouncycastle.operator.jcajce.JcaDigestCalculatorProviderBuilder;
import org.bouncycastle.tsp.TimeStampToken;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.model.api.security.EmbeddedRevocationEvidence;
import stirling.software.common.signing.PadesLevel;

/**
 * Reads which PAdES baseline level (ETSI EN 319 142-1) a signature reaches from what the file
 * carries: B-T needs a signature timestamp over the signature value, B-LT a Document Security Store
 * with an issuer and current OCSP or CRL evidence for every certificate the signature and its
 * timestamp rely on, and B-LTA a valid document timestamp whose revision already held that store.
 *
 * <p>Structural only: whether the signer and the TSA chain up to a trusted root is reported by the
 * caller's PKIX validation, not here. Evidence counts when it was current at the signature
 * timestamp's time, or issued after it.
 */
@Slf4j
public final class LongTermValidationInspector {

    static final String CADES_SUBFILTER = "ETSI.CAdES.detached";
    static final String DOC_TIMESTAMP_SUBFILTER = "ETSI.RFC3161";

    private static final COSName DSS = COSName.getPDFName("DSS");

    private LongTermValidationInspector() {}

    /**
     * @param padesLevel null for a document timestamp or a signature that is not
     *     ETSI.CAdES.detached
     * @param timestampAuthority the TSA certificate of a signature timestamp that verifies over
     *     this signature's value, or of a document timestamp; null when there is neither
     */
    public record Report(
            String padesLevel,
            boolean dssPresent,
            boolean evidenceComplete,
            List<EmbeddedRevocationEvidence> evidence,
            X509Certificate timestampAuthority,
            Date timestampTime) {}

    /**
     * @param pdf the whole file {@code document} was loaded from, used to read earlier revisions
     */
    public static Report inspect(byte[] pdf, PDDocument document, PDSignature signature)
            throws IOException {
        Subject subject = subject(signature);
        Pool pool = pool(document, signature);
        Evaluation evaluation = evaluate(pool, subject);
        if (DOC_TIMESTAMP_SUBFILTER.equals(signature.getSubFilter())) {
            return new Report(
                    null,
                    pool.present(),
                    evaluation.complete(),
                    evaluation.evidence(),
                    subject.signer(),
                    subject.bestTime());
        }
        if (!CADES_SUBFILTER.equals(signature.getSubFilter())) {
            return new Report(
                    null, pool.present(), evaluation.complete(), evaluation.evidence(), null, null);
        }
        PadesLevel level = PadesLevel.B_B;
        if (subject.signatureTimestamp() != null) {
            level = PadesLevel.B_T;
            if (evaluation.complete()) {
                level =
                        archived(pdf, document, signature, subject)
                                ? PadesLevel.B_LTA
                                : PadesLevel.B_LT;
            }
        }
        TimeStampToken token = subject.signatureTimestamp();
        return new Report(
                level.label(),
                pool.present(),
                evaluation.complete(),
                evaluation.evidence(),
                token != null ? tokenSignerCertificate(token) : null,
                token != null ? token.getTimeStampInfo().getGenTime() : null);
    }

    private record Subject(
            X509Certificate signer,
            List<X509Certificate> certificates,
            TimeStampToken signatureTimestamp,
            Date bestTime) {}

    private static Subject subject(PDSignature signature) throws IOException {
        CMSSignedData cms = parseCms(signature.getContents());
        SignerInformation signerInfo = cms.getSignerInfos().getSigners().iterator().next();
        List<X509Certificate> certificates = certificates(cms);
        X509Certificate signer = certificate(cms, signerInfo);
        if (DOC_TIMESTAMP_SUBFILTER.equals(signature.getSubFilter())) {
            Date genTime = null;
            try {
                genTime = new TimeStampToken(cms).getTimeStampInfo().getGenTime();
            } catch (Exception e) {
                log.debug("Unreadable document timestamp: {}", e.getMessage());
            }
            return new Subject(signer, certificates, null, genTime != null ? genTime : new Date());
        }
        TimeStampToken token = signatureTimestamp(signerInfo);
        if (token != null) {
            certificates.addAll(tokenCertificates(token));
            return new Subject(signer, certificates, token, token.getTimeStampInfo().getGenTime());
        }
        Date claimed = signature.getSignDate() != null ? signature.getSignDate().getTime() : null;
        return new Subject(signer, certificates, null, claimed != null ? claimed : new Date());
    }

    // The token must be over this signature's value and signed by the certificate it names; a
    // token copied from another signature would otherwise read as B-T.
    private static TimeStampToken signatureTimestamp(SignerInformation signer) {
        TimeStampToken token = ValidationInfoEmbedder.timestampToken(signer);
        if (token == null) {
            return null;
        }
        try {
            DigestCalculator digest =
                    new JcaDigestCalculatorProviderBuilder()
                            .build()
                            .get(token.getTimeStampInfo().getHashAlgorithm());
            try (OutputStream out = digest.getOutputStream()) {
                out.write(signer.getSignature());
            }
            if (!Arrays.equals(
                    digest.getDigest(), token.getTimeStampInfo().getMessageImprintDigest())) {
                return null;
            }
            X509CertificateHolder tsa = tokenSigner(token);
            return tsa != null
                            && token.isSignatureValid(
                                    new JcaSimpleSignerInfoVerifierBuilder().build(tsa))
                    ? token
                    : null;
        } catch (Exception e) {
            log.debug("Signature timestamp does not verify: {}", e.getMessage());
            return null;
        }
    }

    private static X509CertificateHolder tokenSigner(TimeStampToken token) {
        @SuppressWarnings("unchecked")
        Collection<X509CertificateHolder> matches =
                token.getCertificates().getMatches(token.getSID());
        return matches.isEmpty() ? null : matches.iterator().next();
    }

    private static X509Certificate tokenSignerCertificate(TimeStampToken token) {
        X509CertificateHolder holder = tokenSigner(token);
        if (holder == null) {
            return null;
        }
        try {
            return new JcaX509CertificateConverter().getCertificate(holder);
        } catch (Exception e) {
            log.debug("Unreadable timestamp authority certificate: {}", e.getMessage());
            return null;
        }
    }

    private static List<X509Certificate> tokenCertificates(TimeStampToken token)
            throws IOException {
        List<X509Certificate> result = new ArrayList<>();
        JcaX509CertificateConverter converter = new JcaX509CertificateConverter();
        try {
            for (X509CertificateHolder holder : token.getCertificates().getMatches(null)) {
                result.add(converter.getCertificate(holder));
            }
        } catch (Exception e) {
            throw new IOException("Unreadable timestamp certificate: " + e.getMessage(), e);
        }
        return result;
    }

    private record Pool(
            boolean present,
            List<X509Certificate> certificates,
            List<byte[]> ocsps,
            List<byte[]> crls) {}

    private static Pool pool(PDDocument document, PDSignature signature) throws IOException {
        COSDictionary dss = document.getDocumentCatalog().getCOSObject().getCOSDictionary(DSS);
        if (dss == null) {
            return new Pool(false, List.of(), List.of(), List.of());
        }
        List<byte[]> certs = new ArrayList<>(streams(dss.getCOSArray(COSName.getPDFName("Certs"))));
        List<byte[]> ocsps = new ArrayList<>(streams(dss.getCOSArray(COSName.getPDFName("OCSPs"))));
        List<byte[]> crls = new ArrayList<>(streams(dss.getCOSArray(COSName.getPDFName("CRLs"))));
        COSDictionary vri = dss.getCOSDictionary(COSName.getPDFName("VRI"));
        if (vri != null) {
            COSDictionary entry;
            try {
                entry =
                        vri.getCOSDictionary(
                                COSName.getPDFName(
                                        ValidationInfoEmbedder.sha1Hex(signature.getContents())));
            } catch (NoSuchAlgorithmException e) {
                throw new IOException(e);
            }
            if (entry != null) {
                certs.addAll(streams(entry.getCOSArray(COSName.getPDFName("Cert"))));
                ocsps.addAll(streams(entry.getCOSArray(COSName.getPDFName("OCSP"))));
                crls.addAll(streams(entry.getCOSArray(COSName.getPDFName("CRL"))));
            }
        }
        List<X509Certificate> parsed = new ArrayList<>();
        for (byte[] cert : certs) {
            try {
                parsed.add(
                        (X509Certificate)
                                CertificateFactory.getInstance("X.509")
                                        .generateCertificate(new ByteArrayInputStream(cert)));
            } catch (Exception e) {
                log.debug("Unreadable certificate in the DSS: {}", e.getMessage());
            }
        }
        return new Pool(true, parsed, ocsps, crls);
    }

    private static List<byte[]> streams(COSArray array) throws IOException {
        if (array == null) {
            return List.of();
        }
        List<byte[]> result = new ArrayList<>();
        for (COSBase item : array) {
            COSBase resolved = item instanceof COSObject object ? object.getObject() : item;
            if (resolved instanceof COSStream stream) {
                try (InputStream in = stream.createInputStream()) {
                    result.add(in.readAllBytes());
                }
            }
        }
        return result;
    }

    private record Evaluation(boolean complete, List<EmbeddedRevocationEvidence> evidence) {}

    private record Pending(X509Certificate certificate, String role) {}

    private static Evaluation evaluate(Pool pool, Subject subject) {
        List<X509Certificate> universe = new ArrayList<>(subject.certificates());
        universe.addAll(pool.certificates());
        Map<X509Certificate, EmbeddedRevocationEvidence> results = new LinkedHashMap<>();
        Deque<Pending> pending = new ArrayDeque<>();
        if (subject.signer() != null) {
            pending.add(new Pending(subject.signer(), "signer"));
        }
        if (subject.signatureTimestamp() != null) {
            X509CertificateHolder tsa = tokenSigner(subject.signatureTimestamp());
            if (tsa != null) {
                try {
                    pending.add(
                            new Pending(
                                    new JcaX509CertificateConverter().getCertificate(tsa),
                                    "timestamp"));
                } catch (Exception e) {
                    log.debug("Unreadable timestamp certificate: {}", e.getMessage());
                }
            }
        }
        while (!pending.isEmpty()) {
            Pending next = pending.poll();
            X509Certificate cert = next.certificate();
            if (results.containsKey(cert)) {
                continue;
            }
            String status;
            if (ValidationInfoEmbedder.isSelfSigned(cert)) {
                status = "self-signed";
            } else {
                X509Certificate issuer = ValidationInfoEmbedder.findIssuer(cert, universe);
                if (issuer == null) {
                    status = "issuer-missing";
                } else {
                    pending.add(new Pending(issuer, "ca"));
                    Judged judged = judge(pool, cert, issuer, subject.bestTime());
                    status = judged.status();
                    X509Certificate responder = judged.responder();
                    if (responder != null
                            && responder.getExtensionValue(
                                            OCSPObjectIdentifiers.id_pkix_ocsp_nocheck.getId())
                                    == null) {
                        pending.add(new Pending(responder, "responder"));
                    }
                }
            }
            results.put(
                    cert,
                    new EmbeddedRevocationEvidence(
                            cert.getSubjectX500Principal().getName(), next.role(), status));
        }
        boolean complete =
                !results.isEmpty()
                        && results.values().stream()
                                .allMatch(
                                        e ->
                                                switch (e.status()) {
                                                    case "ocsp", "crl", "self-signed" -> true;
                                                    default -> false;
                                                });
        return new Evaluation(complete, List.copyOf(results.values()));
    }

    private record Judged(String status, X509Certificate responder) {}

    private static Judged judge(Pool pool, X509Certificate cert, X509Certificate issuer, Date at) {
        for (byte[] body : pool.ocsps()) {
            RevocationEvidence.Verdict verdict =
                    retryAtIssue(
                            RevocationEvidence.ocsp(body, cert, issuer, at),
                            ocspIssuedAt(body),
                            at,
                            time -> RevocationEvidence.ocsp(body, cert, issuer, time));
            if (verdict.status() == RevocationEvidence.Status.REVOKED) {
                return new Judged("revoked", null);
            }
            if (verdict.status() == RevocationEvidence.Status.GOOD) {
                return new Judged("ocsp", verdict.responder());
            }
        }
        for (byte[] body : pool.crls()) {
            RevocationEvidence.Verdict verdict =
                    retryAtIssue(
                            RevocationEvidence.crl(body, cert, issuer, at),
                            crlIssuedAt(body),
                            at,
                            time -> RevocationEvidence.crl(body, cert, issuer, time));
            if (verdict.status() == RevocationEvidence.Status.REVOKED) {
                return new Judged("revoked", null);
            }
            if (verdict.status() == RevocationEvidence.Status.GOOD) {
                return new Judged("crl", null);
            }
        }
        return new Judged("missing", null);
    }

    private interface Judge {
        RevocationEvidence.Verdict at(Date time);
    }

    // Evidence fetched after the signature timestamp is judged at its own issue time: it is newer
    // than the time it vouches for, which is what long-term validation needs.
    private static RevocationEvidence.Verdict retryAtIssue(
            RevocationEvidence.Verdict first, Date issuedAt, Date at, Judge judge) {
        if (first.status() != RevocationEvidence.Status.UNUSABLE
                || issuedAt == null
                || !issuedAt.after(at)) {
            return first;
        }
        return judge.at(issuedAt);
    }

    private static Date ocspIssuedAt(byte[] body) {
        try {
            return new OCSPResp(body).getResponseObject() instanceof BasicOCSPResp basic
                    ? basic.getProducedAt()
                    : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static Date crlIssuedAt(byte[] body) {
        try {
            return ((X509CRL)
                            CertificateFactory.getInstance("X.509")
                                    .generateCRL(new ByteArrayInputStream(body)))
                    .getThisUpdate();
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean archived(
            byte[] pdf, PDDocument document, PDSignature signature, Subject subject)
            throws IOException {
        long signatureEnd = revisionEnd(signature);
        for (PDSignature candidate : document.getSignatureDictionaries()) {
            if (!DOC_TIMESTAMP_SUBFILTER.equals(candidate.getSubFilter())) {
                continue;
            }
            long end = revisionEnd(candidate);
            if (end <= signatureEnd
                    || end > pdf.length
                    || !documentTimestampValid(pdf, candidate)) {
                continue;
            }
            try (PDDocument revision = Loader.loadPDF(Arrays.copyOf(pdf, (int) end))) {
                if (evaluate(pool(revision, signature), subject).complete()) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean documentTimestampValid(byte[] pdf, PDSignature timestamp) {
        try {
            TimeStampToken token = new TimeStampToken(parseCms(timestamp.getContents()));
            X509CertificateHolder tsa = tokenSigner(token);
            if (tsa == null
                    || !token.isSignatureValid(
                            new JcaSimpleSignerInfoVerifierBuilder().build(tsa))) {
                return false;
            }
            DigestCalculator digest =
                    new JcaDigestCalculatorProviderBuilder()
                            .build()
                            .get(token.getTimeStampInfo().getHashAlgorithm());
            try (OutputStream out = digest.getOutputStream()) {
                out.write(timestamp.getSignedContent(pdf));
            }
            return Arrays.equals(
                    digest.getDigest(), token.getTimeStampInfo().getMessageImprintDigest());
        } catch (Exception e) {
            log.debug("Document timestamp does not verify: {}", e.getMessage());
            return false;
        }
    }

    static long revisionEnd(PDSignature signature) {
        int[] range = signature.getByteRange();
        return range != null && range.length == 4 ? (long) range[2] + range[3] : -1;
    }

    private static CMSSignedData parseCms(byte[] contents) throws IOException {
        return ValidationInfoEmbedder.parseCms(contents);
    }

    private static List<X509Certificate> certificates(CMSSignedData cms) throws IOException {
        List<X509Certificate> result = new ArrayList<>();
        JcaX509CertificateConverter converter = new JcaX509CertificateConverter();
        try {
            for (X509CertificateHolder holder : cms.getCertificates().getMatches(null)) {
                result.add(converter.getCertificate(holder));
            }
        } catch (Exception e) {
            throw new IOException("Unreadable signature certificate: " + e.getMessage(), e);
        }
        return result;
    }

    private static X509Certificate certificate(CMSSignedData cms, SignerInformation signer)
            throws IOException {
        @SuppressWarnings("unchecked")
        Collection<X509CertificateHolder> matches =
                cms.getCertificates().getMatches(signer.getSID());
        if (matches.isEmpty()) {
            return null;
        }
        try {
            return new JcaX509CertificateConverter().getCertificate(matches.iterator().next());
        } catch (Exception e) {
            throw new IOException("Unreadable signer certificate: " + e.getMessage(), e);
        }
    }
}
