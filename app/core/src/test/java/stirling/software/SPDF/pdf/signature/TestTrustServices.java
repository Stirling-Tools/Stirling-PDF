package stirling.software.SPDF.pdf.signature;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetSocketAddress;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.DERNull;
import org.bouncycastle.asn1.ocsp.OCSPObjectIdentifiers;
import org.bouncycastle.asn1.oiw.OIWObjectIdentifiers;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.AccessDescription;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.asn1.x509.AuthorityInformationAccess;
import org.bouncycastle.asn1.x509.BasicConstraints;
import org.bouncycastle.asn1.x509.CRLDistPoint;
import org.bouncycastle.asn1.x509.CRLReason;
import org.bouncycastle.asn1.x509.DistributionPoint;
import org.bouncycastle.asn1.x509.DistributionPointName;
import org.bouncycastle.asn1.x509.ExtendedKeyUsage;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.GeneralName;
import org.bouncycastle.asn1.x509.GeneralNames;
import org.bouncycastle.asn1.x509.KeyPurposeId;
import org.bouncycastle.asn1.x509.KeyUsage;
import org.bouncycastle.asn1.x509.ReasonFlags;
import org.bouncycastle.asn1.x509.X509ObjectIdentifiers;
import org.bouncycastle.cert.X509CertificateHolder;
import org.bouncycastle.cert.X509v2CRLBuilder;
import org.bouncycastle.cert.jcajce.JcaCertStore;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509CertificateHolder;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.cert.ocsp.BasicOCSPResp;
import org.bouncycastle.cert.ocsp.BasicOCSPRespBuilder;
import org.bouncycastle.cert.ocsp.CertificateID;
import org.bouncycastle.cert.ocsp.CertificateStatus;
import org.bouncycastle.cert.ocsp.OCSPReq;
import org.bouncycastle.cert.ocsp.OCSPRespBuilder;
import org.bouncycastle.cert.ocsp.Req;
import org.bouncycastle.cert.ocsp.RevokedStatus;
import org.bouncycastle.cert.ocsp.jcajce.JcaRespID;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoGeneratorBuilder;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.bouncycastle.operator.jcajce.JcaDigestCalculatorProviderBuilder;
import org.bouncycastle.tsp.TSPAlgorithms;
import org.bouncycastle.tsp.TimeStampRequest;
import org.bouncycastle.tsp.TimeStampResponse;
import org.bouncycastle.tsp.TimeStampResponseGenerator;
import org.bouncycastle.tsp.TimeStampTokenGenerator;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

/**
 * A throwaway PKI for signing tests: root and intermediate CAs, a seal certificate and a TSA
 * certificate, with an OCSP responder, CRLs and an RFC 3161 time-stamp authority served over HTTP
 * on localhost. Every request is counted so tests can assert what the signer fetched.
 */
final class TestTrustServices implements AutoCloseable {

    record Issued(PrivateKey key, X509Certificate cert) {}

    private final HttpServer server;
    private final String baseUrl;
    private final AtomicLong serial = new AtomicLong(1000);
    private final Map<BigInteger, Issued> issuerBySerial = new ConcurrentHashMap<>();
    private final Map<BigInteger, Issued> bySerial = new ConcurrentHashMap<>();
    final AtomicInteger issuerRequests = new AtomicInteger();
    final AtomicInteger ocspRequests = new AtomicInteger();
    final AtomicInteger timestampRequests = new AtomicInteger();

    volatile boolean revokeSeal;
    volatile boolean staleEvidence;
    volatile boolean ocspSignedByStranger;
    volatile boolean forgeTimestamps;
    volatile Extension extraCrlExtension;
    volatile Issued delegatedResponder;
    volatile Issued cycleResponder;
    volatile BigInteger revokedSerial;
    volatile X509Certificate timestampExtraCert;
    volatile boolean revokeSealOnOcspOnly;

    void resetBehaviour() {
        revokeSeal = false;
        staleEvidence = false;
        ocspSignedByStranger = false;
        forgeTimestamps = false;
        extraCrlExtension = null;
        delegatedResponder = null;
        cycleResponder = null;
        revokedSerial = null;
        timestampExtraCert = null;
        revokeSealOnOcspOnly = false;
    }

    final Issued root;
    final Issued intermediate;
    final Issued seal;
    final Issued tsa;

    TestTrustServices() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
        root = issue("CN=Test Root CA, O=Stirling Test", null, CertType.CA, false);
        intermediate =
                issue("CN=Test Document Signing CA, O=Stirling Test", root, CertType.CA, true);
        seal =
                issue(
                        "CN=Stirling PDF Test Seal, O=Stirling PDF Inc, C=US",
                        intermediate,
                        CertType.SIGNER,
                        true);
        tsa =
                issue(
                        "CN=Test Timestamp Authority, O=Stirling Test",
                        intermediate,
                        CertType.TSA,
                        true);
        server.createContext("/ocsp", this::ocsp);
        server.createContext("/crl", this::crl);
        server.createContext("/tsa", this::timestamp);
        server.createContext("/ca/", this::caIssuer);
        server.start();
    }

    String tsaUrl() {
        return baseUrl + "/tsa";
    }

    List<X509Certificate> sealChain() {
        return List.of(seal.cert(), intermediate.cert(), root.cert());
    }

    KeyStore sealKeyStore(char[] password) throws Exception {
        KeyStore ks = KeyStore.getInstance("PKCS12");
        ks.load(null, null);
        ks.setKeyEntry("seal", seal.key(), password, sealChain().toArray(new Certificate[0]));
        return ks;
    }

    /** A keystore holding only the leaf, as smart cards and many exported keys do. */
    KeyStore leafOnlyKeyStore(char[] password) throws Exception {
        KeyStore ks = KeyStore.getInstance("PKCS12");
        ks.load(null, null);
        ks.setKeyEntry("seal", seal.key(), password, new Certificate[] {seal.cert()});
        return ks;
    }

    private void caIssuer(HttpExchange exchange) throws IOException {
        issuerRequests.incrementAndGet();
        String path = exchange.getRequestURI().getPath();
        Issued issued = bySerial.get(new BigInteger(path.substring(path.lastIndexOf('/') + 1)));
        if (issued == null) {
            exchange.sendResponseHeaders(404, -1);
            exchange.close();
            return;
        }
        try {
            byte[] body = issued.cert().getEncoded();
            exchange.getResponseHeaders().add("Content-Type", "application/pkix-cert");
            exchange.sendResponseHeaders(200, body.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(body);
            }
        } catch (java.security.cert.CertificateEncodingException e) {
            throw new IOException(e);
        }
    }

    private enum CertType {
        CA,
        SIGNER,
        TSA,
        OCSP_RESPONDER,
        OCSP_RESPONDER_NOCHECK,
        SIGNER_NOCHECK
    }

    /** A keystore whose leaf also carries the OCSP-signing and nocheck extensions. */
    KeyStore noCheckSignerKeyStore(char[] password) throws Exception {
        Issued leaf =
                issue(
                        "CN=Stirling PDF NoCheck Seal, O=Stirling PDF Inc, C=US",
                        intermediate,
                        CertType.SIGNER_NOCHECK,
                        true);
        return keyStore(leaf, password, intermediate.cert(), root.cert());
    }

    /** Has timestamps carry a nocheck responder that names no revocation source. */
    X509Certificate bundleResponderInTimestamps() throws Exception {
        timestampExtraCert =
                issue(
                                "CN=Test Bundled OCSP Responder, O=Stirling Test",
                                intermediate,
                                CertType.OCSP_RESPONDER_NOCHECK,
                                false)
                        .cert();
        return timestampExtraCert;
    }

    private static KeyStore keyStore(Issued leaf, char[] password, X509Certificate... rest)
            throws Exception {
        Certificate[] chain = new Certificate[rest.length + 1];
        chain[0] = leaf.cert();
        System.arraycopy(rest, 0, chain, 1, rest.length);
        KeyStore ks = KeyStore.getInstance("PKCS12");
        ks.load(null, null);
        ks.setKeyEntry("seal", leaf.key(), password, chain);
        return ks;
    }

    /** Has the intermediate's OCSP responses signed by a delegated responder from now on. */
    Issued delegateOcsp(boolean noCheck) throws Exception {
        return delegateOcsp(noCheck, true);
    }

    /** As {@link #delegateOcsp(boolean)}, with a responder that may name no OCSP or CRL. */
    Issued delegateOcsp(boolean noCheck, boolean revocationUrls) throws Exception {
        delegatedResponder =
                issue(
                        "CN=Test OCSP Responder, O=Stirling Test",
                        intermediate,
                        noCheck ? CertType.OCSP_RESPONDER_NOCHECK : CertType.OCSP_RESPONDER,
                        revocationUrls);
        return delegatedResponder;
    }

    /** Two delegated responders, each answering for the other's certificate. */
    void delegateOcspInCycle() throws Exception {
        delegateOcsp(false);
        cycleResponder =
                issue(
                        "CN=Test OCSP Responder 2, O=Stirling Test",
                        intermediate,
                        CertType.OCSP_RESPONDER,
                        true);
    }

    /** A keystore whose leaf publishes its CRL only for key compromise. */
    KeyStore reasonLimitedKeyStore(char[] password) throws Exception {
        Issued limited =
                issue(
                        "CN=Stirling PDF Reason-Limited Seal, O=Stirling PDF Inc, C=US",
                        intermediate,
                        CertType.SIGNER,
                        true,
                        new ReasonFlags(ReasonFlags.keyCompromise));
        KeyStore ks = KeyStore.getInstance("PKCS12");
        ks.load(null, null);
        ks.setKeyEntry(
                "seal",
                limited.key(),
                password,
                new Certificate[] {limited.cert(), intermediate.cert(), root.cert()});
        return ks;
    }

    private Issued issue(String subject, Issued issuer, CertType type, boolean revocationUrls)
            throws Exception {
        return issue(subject, issuer, type, revocationUrls, null);
    }

    private Issued issue(
            String subject,
            Issued issuer,
            CertType type,
            boolean revocationUrls,
            ReasonFlags crlReasons)
            throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair pair = generator.generateKeyPair();
        X500Name subjectName = new X500Name(subject);
        X500Name issuerName =
                issuer == null
                        ? subjectName
                        : X500Name.getInstance(
                                issuer.cert().getSubjectX500Principal().getEncoded());
        BigInteger serialNumber = BigInteger.valueOf(serial.incrementAndGet());
        Date notBefore = new Date(System.currentTimeMillis() - 60_000);
        Date notAfter = new Date(System.currentTimeMillis() + 365L * 24 * 3600 * 1000);
        JcaX509v3CertificateBuilder builder =
                new JcaX509v3CertificateBuilder(
                        issuerName,
                        serialNumber,
                        notBefore,
                        notAfter,
                        subjectName,
                        pair.getPublic());
        switch (type) {
            case CA -> {
                builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(true));
                builder.addExtension(
                        Extension.keyUsage,
                        true,
                        new KeyUsage(KeyUsage.keyCertSign | KeyUsage.cRLSign));
            }
            case SIGNER -> {
                builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
                builder.addExtension(
                        Extension.keyUsage,
                        true,
                        new KeyUsage(KeyUsage.digitalSignature | KeyUsage.nonRepudiation));
            }
            case TSA -> {
                builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
                builder.addExtension(
                        Extension.keyUsage, true, new KeyUsage(KeyUsage.digitalSignature));
                builder.addExtension(
                        Extension.extendedKeyUsage,
                        true,
                        new ExtendedKeyUsage(KeyPurposeId.id_kp_timeStamping));
            }
            case SIGNER_NOCHECK -> {
                builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
                builder.addExtension(
                        Extension.keyUsage,
                        true,
                        new KeyUsage(KeyUsage.digitalSignature | KeyUsage.nonRepudiation));
                builder.addExtension(
                        Extension.extendedKeyUsage,
                        false,
                        new ExtendedKeyUsage(KeyPurposeId.id_kp_OCSPSigning));
                builder.addExtension(
                        OCSPObjectIdentifiers.id_pkix_ocsp_nocheck, false, DERNull.INSTANCE);
            }
            case OCSP_RESPONDER, OCSP_RESPONDER_NOCHECK -> {
                builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
                builder.addExtension(
                        Extension.keyUsage, true, new KeyUsage(KeyUsage.digitalSignature));
                builder.addExtension(
                        Extension.extendedKeyUsage,
                        false,
                        new ExtendedKeyUsage(KeyPurposeId.id_kp_OCSPSigning));
                if (type == CertType.OCSP_RESPONDER_NOCHECK) {
                    builder.addExtension(
                            OCSPObjectIdentifiers.id_pkix_ocsp_nocheck, false, DERNull.INSTANCE);
                }
            }
        }
        if (revocationUrls) {
            builder.addExtension(
                    Extension.authorityInfoAccess,
                    false,
                    new AuthorityInformationAccess(
                            new AccessDescription[] {
                                new AccessDescription(
                                        X509ObjectIdentifiers.id_ad_ocsp,
                                        new GeneralName(
                                                GeneralName.uniformResourceIdentifier,
                                                baseUrl + "/ocsp")),
                                new AccessDescription(
                                        X509ObjectIdentifiers.id_ad_caIssuers,
                                        new GeneralName(
                                                GeneralName.uniformResourceIdentifier,
                                                baseUrl + "/ca/" + issuer.cert().getSerialNumber()))
                            }));
            builder.addExtension(
                    Extension.cRLDistributionPoints,
                    false,
                    new CRLDistPoint(
                            new DistributionPoint[] {
                                new DistributionPoint(
                                        new DistributionPointName(
                                                new GeneralNames(
                                                        new GeneralName(
                                                                GeneralName
                                                                        .uniformResourceIdentifier,
                                                                baseUrl
                                                                        + "/crl/"
                                                                        + issuerName.hashCode()))),
                                        crlReasons,
                                        null)
                            }));
        }
        PrivateKey signingKey = issuer == null ? pair.getPrivate() : issuer.key();
        X509CertificateHolder holder =
                builder.build(new JcaContentSignerBuilder("SHA256withECDSA").build(signingKey));
        X509Certificate cert = new JcaX509CertificateConverter().getCertificate(holder);
        Issued issued = new Issued(pair.getPrivate(), cert);
        bySerial.put(serialNumber, issued);
        if (issuer != null) {
            issuerBySerial.put(serialNumber, issuer);
        }
        return issued;
    }

    private Issued responderFor(Issued issuer, BigInteger serial) {
        Issued delegate = delegatedResponder;
        Issued other = cycleResponder;
        if (delegate == null || issuer != intermediate) {
            return issuer;
        }
        if (other != null && serial.equals(delegate.cert().getSerialNumber())) {
            return other;
        }
        return delegate;
    }

    private void ocsp(HttpExchange exchange) throws IOException {
        ocspRequests.incrementAndGet();
        try (InputStream in = exchange.getRequestBody()) {
            OCSPReq request = new OCSPReq(in.readAllBytes());
            Req first = request.getRequestList()[0];
            Issued issuer = issuerBySerial.get(first.getCertID().getSerialNumber());
            if (issuer == null) {
                reply(exchange, 404, "text/plain", "unknown".getBytes());
                return;
            }
            Issued responder = responderFor(issuer, first.getCertID().getSerialNumber());
            BasicOCSPRespBuilder builder =
                    new BasicOCSPRespBuilder(
                            new JcaRespID(
                                    responder.cert().getPublicKey(),
                                    new JcaDigestCalculatorProviderBuilder()
                                            .build()
                                            .get(CertificateID.HASH_SHA1)));
            Date[] window = updateWindow();
            for (Req req : request.getRequestList()) {
                BigInteger requested = req.getCertID().getSerialNumber();
                CertificateStatus status =
                        ((revokeSeal || revokeSealOnOcspOnly)
                                                && requested.equals(seal.cert().getSerialNumber()))
                                        || requested.equals(revokedSerial)
                                ? new RevokedStatus(window[0], CRLReason.keyCompromise)
                                : CertificateStatus.GOOD;
                builder.addResponse(req.getCertID(), status, window[0], window[1], null);
            }
            BasicOCSPResp basic =
                    builder.build(
                            new JcaContentSignerBuilder("SHA256withECDSA")
                                    .build(ocspSignedByStranger ? seal.key() : responder.key()),
                            new X509CertificateHolder[] {
                                new JcaX509CertificateHolder(responder.cert())
                            },
                            new Date());
            byte[] body =
                    new OCSPRespBuilder().build(OCSPRespBuilder.SUCCESSFUL, basic).getEncoded();
            reply(exchange, 200, "application/ocsp-response", body);
        } catch (Exception e) {
            reply(exchange, 500, "text/plain", e.toString().getBytes());
        }
    }

    private void crl(HttpExchange exchange) throws IOException {
        try {
            String id = exchange.getRequestURI().getPath().substring("/crl/".length());
            Issued issuer =
                    List.of(root, intermediate).stream()
                            .filter(
                                    i ->
                                            String.valueOf(
                                                            X500Name.getInstance(
                                                                            i.cert()
                                                                                    .getSubjectX500Principal()
                                                                                    .getEncoded())
                                                                    .hashCode())
                                                    .equals(id))
                            .findFirst()
                            .orElseThrow();
            Date[] window = updateWindow();
            X509v2CRLBuilder builder =
                    new X509v2CRLBuilder(
                            X500Name.getInstance(
                                    issuer.cert().getSubjectX500Principal().getEncoded()),
                            window[0]);
            builder.setNextUpdate(window[1]);
            if (extraCrlExtension != null) {
                builder.addExtension(extraCrlExtension);
            }
            if (revokedSerial != null && issuer == intermediate) {
                builder.addCRLEntry(revokedSerial, window[0], CRLReason.keyCompromise);
            }
            if (revokeSeal && issuer == intermediate) {
                builder.addCRLEntry(
                        seal.cert().getSerialNumber(), window[0], CRLReason.keyCompromise);
            }
            byte[] body =
                    builder.build(
                                    new JcaContentSignerBuilder("SHA256withECDSA")
                                            .build(issuer.key()))
                            .getEncoded();
            reply(exchange, 200, "application/pkix-crl", body);
        } catch (Exception e) {
            reply(exchange, 500, "text/plain", e.toString().getBytes());
        }
    }

    private void timestamp(HttpExchange exchange) throws IOException {
        timestampRequests.incrementAndGet();
        try (InputStream in = exchange.getRequestBody()) {
            TimeStampRequest request = new TimeStampRequest(in.readAllBytes());
            TimeStampTokenGenerator generator =
                    new TimeStampTokenGenerator(
                            new JcaSimpleSignerInfoGeneratorBuilder()
                                    .build(
                                            "SHA256withECDSA",
                                            forgeTimestamps ? seal.key() : tsa.key(),
                                            tsa.cert()),
                            new JcaDigestCalculatorProviderBuilder()
                                    .build()
                                    .get(new AlgorithmIdentifier(OIWObjectIdentifiers.idSHA1)),
                            new ASN1ObjectIdentifier("1.3.6.1.4.1.99999.1"));
            List<X509Certificate> tokenCerts =
                    new ArrayList<>(List.of(tsa.cert(), intermediate.cert()));
            if (timestampExtraCert != null) {
                tokenCerts.add(timestampExtraCert);
            }
            generator.addCertificates(new JcaCertStore(tokenCerts));
            TimeStampResponse response =
                    new TimeStampResponseGenerator(generator, TSPAlgorithms.ALLOWED)
                            .generate(
                                    request,
                                    BigInteger.valueOf(serial.incrementAndGet()),
                                    new Date());
            reply(exchange, 200, "application/timestamp-reply", response.getEncoded());
        } catch (Exception e) {
            reply(exchange, 500, "text/plain", e.toString().getBytes());
        }
    }

    private Date[] updateWindow() {
        long now = System.currentTimeMillis();
        long day = 24L * 3600 * 1000;
        return staleEvidence
                ? new Date[] {new Date(now - 3 * day), new Date(now - day)}
                : new Date[] {new Date(now), new Date(now + 7 * day)};
    }

    private static void reply(HttpExchange exchange, int status, String type, byte[] body)
            throws IOException {
        exchange.getResponseHeaders().add("Content-Type", type);
        exchange.sendResponseHeaders(status, body.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(body);
        }
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
