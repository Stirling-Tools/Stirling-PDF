package stirling.software.SPDF.pdf.signature;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateException;
import java.security.cert.CertificateParsingException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSBase;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.bouncycastle.asn1.ASN1InputStream;
import org.bouncycastle.asn1.cms.Attribute;
import org.bouncycastle.asn1.cms.AttributeTable;
import org.bouncycastle.asn1.cms.ContentInfo;
import org.bouncycastle.asn1.ocsp.OCSPObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.x509.KeyPurposeId;
import org.bouncycastle.asn1.x509.X509ObjectIdentifiers;
import org.bouncycastle.cert.X509CertificateHolder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.tsp.TimeStampToken;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.util.ExceptionUtils;

/**
 * Adds a Document Security Store (ISO 32000-2 12.8.4.3, PAdES B-LT) for the last signature in a
 * PDF: every certificate in its chain and its timestamp's chain, with an OCSP response or CRL for
 * each certificate below a self-signed root, and for each delegated OCSP responder that signed one
 * unless it carries id-pkix-ocsp-nocheck. Issuers the signer left out are fetched from the
 * certificate's authority information access. The update is appended incrementally, so the existing
 * signature stays valid, including under DocMDP certification.
 *
 * <p>Fails rather than writing an incomplete store: a file that claims B-LT but cannot be validated
 * once its certificates expire is worse than a refused request.
 */
@Slf4j
public final class ValidationInfoEmbedder {

    private static final COSName DSS = COSName.getPDFName("DSS");
    private static final COSName CERTS = COSName.getPDFName("Certs");
    private static final COSName OCSPS = COSName.getPDFName("OCSPs");
    private static final COSName CRLS = COSName.getPDFName("CRLs");
    private static final COSName VRI = COSName.getPDFName("VRI");

    private ValidationInfoEmbedder() {}

    private static final int MAX_FETCHED_ISSUERS = 8;

    /**
     * @throws IllegalArgumentException when a certificate's issuer or revocation status cannot be
     *     obtained; the message names the certificates
     */
    public static void embed(File signedPdf, OutputStream output, RevocationSource revocation)
            throws IOException {
        try (PDDocument doc = Loader.loadPDF(signedPdf)) {
            PDSignature signature = newestSignature(doc);
            if (signature == null) {
                throw new IOException("The document has no signature to add validation data for");
            }
            byte[] contents = signature.getContents();
            Evidence evidence = collect(parseCms(contents), revocation);

            COSDictionary catalog = doc.getDocumentCatalog().getCOSObject();
            COSDictionary dss = dictionary(catalog, DSS);
            List<COSStream> certStreams = streams(doc, evidence.certificates());
            List<COSStream> ocspStreams = streams(doc, evidence.ocspResponses());
            List<COSStream> crlStreams = streams(doc, evidence.crls());
            append(array(dss, CERTS), certStreams);
            append(array(dss, OCSPS), ocspStreams);
            append(array(dss, CRLS), crlStreams);

            COSDictionary vriEntry = new COSDictionary();
            vriEntry.setItem(COSName.getPDFName("Cert"), arrayOf(certStreams));
            vriEntry.setItem(COSName.getPDFName("OCSP"), arrayOf(ocspStreams));
            vriEntry.setItem(COSName.getPDFName("CRL"), arrayOf(crlStreams));
            vriEntry.setNeedToBeUpdated(true);
            COSDictionary vri = dictionary(dss, VRI);
            vri.setItem(COSName.getPDFName(sha1Hex(contents)), vriEntry);

            catalog.setNeedToBeUpdated(true);
            doc.saveIncremental(output);
        } catch (CertificateException | NoSuchAlgorithmException e) {
            throw new IOException("Could not build validation data: " + e.getMessage(), e);
        }
    }

    // Field order is not signing order: a signature put in an earlier empty field is listed first,
    // so take the one whose byte range ends last, which covers the newest revision.
    private static PDSignature newestSignature(PDDocument doc) {
        PDSignature newest = null;
        long newestEnd = -1;
        for (PDSignature signature : doc.getSignatureDictionaries()) {
            int[] range = signature.getByteRange();
            long end = range.length == 4 ? (long) range[2] + range[3] : -1;
            if (end > newestEnd) {
                newest = signature;
                newestEnd = end;
            }
        }
        return newest;
    }

    private record Evidence(
            List<byte[]> certificates, List<byte[]> ocspResponses, List<byte[]> crls) {}

    private static Evidence collect(CMSSignedData cms, RevocationSource revocation)
            throws CertificateException, IOException {
        Map<String, X509Certificate> certs = new LinkedHashMap<>();
        Map<String, X509Certificate> signingCerts = new LinkedHashMap<>();
        addAll(certs, cms.getCertificates().getMatches(null));
        for (SignerInformation signer : cms.getSignerInfos().getSigners()) {
            addAll(signingCerts, cms.getCertificates().getMatches(signer.getSID()));
            TimeStampToken token = timestampToken(signer);
            if (token != null) {
                addAll(certs, token.getCertificates().getMatches(null));
                addAll(signingCerts, token.getCertificates().getMatches(token.getSID()));
            }
        }

        completeChains(certs, revocation);

        Collector collector = new Collector(certs, signingCerts.keySet(), revocation, new Date());
        List<String> missing = new ArrayList<>();
        for (X509Certificate cert : List.copyOf(certs.values())) {
            List<String> reasons = new ArrayList<>();
            if (!collector.resolve(cert, new ArrayList<>(), reasons)) {
                missing.add(
                        describe(cert)
                                + " ("
                                + (reasons.isEmpty()
                                        ? revocationSources(cert)
                                        : String.join("; ", reasons))
                                + ")");
            }
        }
        List<byte[]> ocsps = collector.ocsps;
        List<byte[]> crls = collector.crls;
        collector.responders.forEach(certs::putIfAbsent);
        if (!missing.isEmpty()) {
            throw ExceptionUtils.createIllegalArgumentException(
                    "error.longTermValidationUnavailable",
                    "Long-term validation data could not be collected for: {0}. Use a"
                            + " certificate whose CA publishes OCSP or CRLs this server may reach"
                            + " (system.html.urlSecurity), or a lower signature level.",
                    String.join("; ", missing));
        }

        List<byte[]> encoded = new ArrayList<>();
        for (X509Certificate cert : certs.values()) {
            encoded.add(cert.getEncoded());
        }
        return new Evidence(encoded, ocsps, crls);
    }

    private static void completeChains(
            Map<String, X509Certificate> certs, RevocationSource revocation)
            throws CertificateException {
        Set<String> attempted = new HashSet<>();
        int fetched = 0;
        boolean added = true;
        while (added && fetched < MAX_FETCHED_ISSUERS) {
            added = false;
            for (X509Certificate cert : List.copyOf(certs.values())) {
                if (isSelfSigned(cert)
                        || findIssuer(cert, certs.values()) != null
                        || !attempted.add(fingerprint(cert))) {
                    continue;
                }
                X509Certificate issuer = fetchIssuerQuietly(revocation, cert);
                if (issuer != null && certs.putIfAbsent(fingerprint(issuer), issuer) == null) {
                    fetched++;
                    added = true;
                    break;
                }
            }
        }
    }

    private static X509Certificate fetchIssuerQuietly(
            RevocationSource revocation, X509Certificate cert) {
        try {
            return revocation.fetchIssuer(cert);
        } catch (IOException e) {
            log.warn("Issuer fetch failed for {}: {}", describe(cert), e.getMessage());
            return null;
        }
    }

    private static String revocationSources(X509Certificate cert) {
        List<String> urls = new ArrayList<>();
        try {
            urls.addAll(
                    HttpRevocationSource.accessLocations(cert, X509ObjectIdentifiers.id_ad_ocsp));
            urls.addAll(HttpRevocationSource.distributionPoints(cert));
        } catch (IOException e) {
            log.debug("Unreadable revocation extensions on {}", describe(cert));
        }
        return urls.isEmpty()
                ? "the certificate names no OCSP responder or CRL"
                : "no OCSP response or CRL from " + String.join(", ", urls);
    }

    private static String describe(X509Certificate cert) {
        return cert.getSubjectX500Principal().getName();
    }

    private interface Fetch {
        byte[] get() throws IOException;
    }

    /**
     * Finds revocation evidence certificate by certificate. Evidence signed by a delegated OCSP
     * responder counts only once the responder's own status is established, unless it carries
     * id-pkix-ocsp-nocheck (RFC 6960 4.2.2.2.1). The exemption never covers a certificate that
     * signed the document or its timestamp, whatever extensions it carries; a responder whose
     * status cannot be established makes its response unusable, so the certificate's CRL is tried
     * instead. Responder chains are bounded in depth and count, and a responder already on the
     * chain cannot vouch for it, so responders cannot prove each other good in a cycle.
     */
    private static final class Collector {
        private static final int MAX_RESPONDER_DEPTH = 3;
        private static final int MAX_RESPONDERS = 8;

        private final Map<String, X509Certificate> certs;
        private final Set<String> signingCerts;
        private final RevocationSource revocation;
        private final Date now;
        private final Set<String> resolved = new HashSet<>();
        private final List<byte[]> ocsps = new ArrayList<>();
        private final List<byte[]> crls = new ArrayList<>();
        private final Map<String, X509Certificate> responders = new LinkedHashMap<>();
        private int respondersChecked;

        private Collector(
                Map<String, X509Certificate> certs,
                Set<String> signingCerts,
                RevocationSource revocation,
                Date now) {
            this.certs = certs;
            this.signingCerts = signingCerts;
            this.revocation = revocation;
            this.now = now;
        }

        private boolean resolve(X509Certificate cert, List<String> path, List<String> reasons)
                throws CertificateException {
            String id = fingerprint(cert);
            if (isSelfSigned(cert)
                    || (isNoCheckResponder(cert) && !signingCerts.contains(id))
                    || resolved.contains(id)) {
                return true;
            }
            if (path.contains(id)) {
                reasons.add("its OCSP responder depends on itself for its own status");
                return false;
            }
            if (!path.isEmpty()
                    && (path.size() > MAX_RESPONDER_DEPTH
                            || ++respondersChecked > MAX_RESPONDERS)) {
                reasons.add("too many delegated OCSP responders to check");
                return false;
            }
            X509Certificate issuer = issuerOf(cert);
            if (issuer == null) {
                reasons.add("issuer certificate not found");
                return false;
            }
            List<String> nested = new ArrayList<>(path);
            nested.add(id);
            byte[][] accepted = new byte[1][];
            X509Certificate[] responder = new X509Certificate[1];
            fetchQuietly(
                    () ->
                            revocation.fetchOcsp(
                                    cert,
                                    issuer,
                                    body -> {
                                        RevocationEvidence.Verdict verdict =
                                                RevocationEvidence.ocsp(body, cert, issuer, now);
                                        X509Certificate signer = verdict.responder();
                                        if (signer != null
                                                && !resolveResponder(signer, nested, reasons)) {
                                            return false;
                                        }
                                        if (!admit(verdict, cert, reasons)) {
                                            return false;
                                        }
                                        accepted[0] = body;
                                        responder[0] = signer;
                                        return true;
                                    }));
            if (accepted[0] != null) {
                ocsps.add(accepted[0]);
                if (responder[0] != null) {
                    responders.putIfAbsent(fingerprint(responder[0]), responder[0]);
                }
                resolved.add(id);
                return true;
            }
            fetchQuietly(
                    () ->
                            revocation.fetchCrl(
                                    cert,
                                    body -> {
                                        if (!admit(
                                                RevocationEvidence.crl(body, cert, issuer, now),
                                                cert,
                                                reasons)) {
                                            return false;
                                        }
                                        accepted[0] = body;
                                        return true;
                                    }));
            if (accepted[0] != null) {
                crls.add(accepted[0]);
                resolved.add(id);
                return true;
            }
            fetchQuietly(
                    () ->
                            revocation.fetchReasonLimitedCrl(
                                    cert,
                                    body -> {
                                        admit(
                                                RevocationEvidence.crl(body, cert, issuer, now),
                                                cert,
                                                new ArrayList<>());
                                        return false;
                                    }));
            return false;
        }

        private boolean resolveResponder(
                X509Certificate responder, List<String> path, List<String> reasons) {
            List<String> responderReasons = new ArrayList<>();
            try {
                if (resolve(responder, path, responderReasons)) {
                    return true;
                }
            } catch (CertificateException e) {
                responderReasons.add("unreadable certificate");
            } catch (RevokedCertificateException e) {
                responderReasons.add("revoked");
            }
            reasons.add(
                    "OCSP responder "
                            + describe(responder)
                            + " has no usable revocation status of its own ("
                            + String.join("; ", responderReasons)
                            + ")");
            return false;
        }

        private X509Certificate issuerOf(X509Certificate cert) {
            X509Certificate issuer = findIssuer(cert, certs.values());
            return issuer != null ? issuer : findIssuer(cert, responders.values());
        }
    }

    private static boolean isNoCheckResponder(X509Certificate cert) {
        try {
            List<String> usages = cert.getExtendedKeyUsage();
            return cert.getBasicConstraints() == -1
                    && usages != null
                    && usages.contains(KeyPurposeId.id_kp_OCSPSigning.getId())
                    && cert.getExtensionValue(OCSPObjectIdentifiers.id_pkix_ocsp_nocheck.getId())
                            != null;
        } catch (CertificateParsingException e) {
            return false;
        }
    }

    // The source's return value is ignored in favour of what the caller records, so a source that
    // skips the check cannot slip unvalidated evidence into the DSS.
    private static boolean admit(
            RevocationEvidence.Verdict verdict, X509Certificate cert, List<String> rejected) {
        return switch (verdict.status()) {
            case GOOD -> true;
            case REVOKED ->
                    throw new RevokedCertificateException(
                            "The certificate "
                                    + describe(cert)
                                    + " is revoked, so a signature made with it is not valid.");
            case UNUSABLE -> {
                rejected.add(verdict.reason());
                yield false;
            }
        };
    }

    private static byte[] fetchQuietly(Fetch fetch) {
        try {
            return fetch.get();
        } catch (IOException e) {
            log.warn("Revocation fetch failed: {}", e.getMessage());
            return null;
        }
    }

    private static TimeStampToken timestampToken(SignerInformation signer) {
        AttributeTable unsigned = signer.getUnsignedAttributes();
        if (unsigned == null) {
            return null;
        }
        Attribute attribute = unsigned.get(PKCSObjectIdentifiers.id_aa_signatureTimeStampToken);
        if (attribute == null) {
            return null;
        }
        try {
            return new TimeStampToken(
                    new CMSSignedData(
                            attribute
                                    .getAttrValues()
                                    .getObjectAt(0)
                                    .toASN1Primitive()
                                    .getEncoded()));
        } catch (Exception e) {
            log.warn("Unreadable signature timestamp: {}", e.getMessage());
            return null;
        }
    }

    private static void addAll(
            Map<String, X509Certificate> target, Iterable<X509CertificateHolder> holders)
            throws CertificateException {
        JcaX509CertificateConverter converter = new JcaX509CertificateConverter();
        for (X509CertificateHolder holder : holders) {
            X509Certificate cert = converter.getCertificate(holder);
            target.putIfAbsent(fingerprint(cert), cert);
        }
    }

    private static String fingerprint(X509Certificate cert) throws CertificateException {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
        } catch (NoSuchAlgorithmException e) {
            throw new CertificateException(e);
        }
    }

    private static boolean isSelfSigned(X509Certificate cert) {
        if (!cert.getSubjectX500Principal().equals(cert.getIssuerX500Principal())) {
            return false;
        }
        try {
            cert.verify(cert.getPublicKey());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static X509Certificate findIssuer(
            X509Certificate cert, Iterable<X509Certificate> candidates) {
        for (X509Certificate candidate : candidates) {
            if (!candidate.getSubjectX500Principal().equals(cert.getIssuerX500Principal())) {
                continue;
            }
            try {
                cert.verify(candidate.getPublicKey());
                return candidate;
            } catch (Exception ignored) {
                // Same name, different key (a re-keyed CA); keep looking.
            }
        }
        return null;
    }

    // /Contents is zero-padded to its reserved size; read just the CMS object at its start.
    private static CMSSignedData parseCms(byte[] contents) throws IOException {
        try (ASN1InputStream in = new ASN1InputStream(new ByteArrayInputStream(contents))) {
            return new CMSSignedData(ContentInfo.getInstance(in.readObject()));
        } catch (Exception e) {
            throw new IOException("Unreadable signature: " + e.getMessage(), e);
        }
    }

    private static String sha1Hex(byte[] contents) throws NoSuchAlgorithmException {
        return HexFormat.of()
                .withUpperCase()
                .formatHex(MessageDigest.getInstance("SHA-1").digest(contents));
    }

    private static List<COSStream> streams(PDDocument doc, List<byte[]> items) throws IOException {
        List<COSStream> result = new ArrayList<>();
        for (byte[] item : items) {
            COSStream stream = doc.getDocument().createCOSStream();
            try (OutputStream out = stream.createOutputStream()) {
                out.write(item);
            }
            stream.setNeedToBeUpdated(true);
            result.add(stream);
        }
        return result;
    }

    private static COSDictionary dictionary(COSDictionary parent, COSName key) {
        COSDictionary existing = parent.getCOSDictionary(key);
        COSDictionary dict = existing != null ? existing : new COSDictionary();
        if (existing == null) {
            parent.setItem(key, dict);
        }
        dict.setNeedToBeUpdated(true);
        return dict;
    }

    private static COSArray array(COSDictionary parent, COSName key) {
        COSArray existing = parent.getCOSArray(key);
        COSArray array = existing != null ? existing : new COSArray();
        if (existing == null) {
            parent.setItem(key, array);
        }
        array.setNeedToBeUpdated(true);
        return array;
    }

    private static void append(COSArray array, List<COSStream> streams) {
        for (COSBase stream : streams) {
            array.add(stream);
        }
    }

    private static COSArray arrayOf(List<COSStream> streams) {
        COSArray array = new COSArray();
        append(array, streams);
        array.setNeedToBeUpdated(true);
        return array;
    }
}
