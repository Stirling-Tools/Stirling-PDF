package stirling.software.SPDF.pdf.signature;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.GeneralSecurityException;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.function.Predicate;

import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.ASN1OctetString;
import org.bouncycastle.asn1.ASN1Primitive;
import org.bouncycastle.asn1.x509.AccessDescription;
import org.bouncycastle.asn1.x509.AuthorityInformationAccess;
import org.bouncycastle.asn1.x509.CRLDistPoint;
import org.bouncycastle.asn1.x509.DistributionPoint;
import org.bouncycastle.asn1.x509.DistributionPointName;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.GeneralName;
import org.bouncycastle.asn1.x509.GeneralNames;
import org.bouncycastle.asn1.x509.X509ObjectIdentifiers;
import org.bouncycastle.cert.jcajce.JcaX509CertificateHolder;
import org.bouncycastle.cert.ocsp.BasicOCSPResp;
import org.bouncycastle.cert.ocsp.CertificateID;
import org.bouncycastle.cert.ocsp.OCSPReq;
import org.bouncycastle.cert.ocsp.OCSPReqBuilder;
import org.bouncycastle.cert.ocsp.OCSPResp;
import org.bouncycastle.cert.ocsp.SingleResp;
import org.bouncycastle.operator.jcajce.JcaDigestCalculatorProviderBuilder;

import lombok.extern.slf4j.Slf4j;

/**
 * Fetches OCSP responses, CRLs and missing issuer certificates from the URLs named in a
 * certificate.
 *
 * <p>The URLs come from certificates a user uploads and from those a time-stamp authority returns,
 * so they are attacker-influenced. Every URL must pass {@code urlPolicy} (the server's SSRF
 * policy), and is capped to http(s), short timeouts, no redirects and a response size limit,
 * because a misbehaving responder must not stall or exhaust a signing request. Hosts that resolve
 * to link-local, wildcard or multicast addresses, or to the AWS IPv6 metadata address, are refused
 * whatever the policy says: no CA publishes revocation data there, and they reach cloud credential
 * endpoints.
 */
@Slf4j
public final class HttpRevocationSource implements RevocationSource {

    private static final int MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
    private static final Duration TIMEOUT = Duration.ofSeconds(10);
    private static final InetAddress AWS_IPV6_METADATA = literalAddress("fd00:ec2::254");

    private static final HttpClient CLIENT =
            HttpClient.newBuilder()
                    .connectTimeout(TIMEOUT)
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .build();

    private final Predicate<String> urlPolicy;

    public HttpRevocationSource(Predicate<String> urlPolicy) {
        this.urlPolicy = urlPolicy;
    }

    @Override
    public byte[] fetchOcsp(X509Certificate cert, X509Certificate issuer) throws IOException {
        List<String> urls = accessLocations(cert, X509ObjectIdentifiers.id_ad_ocsp);
        if (urls.isEmpty()) {
            return null;
        }
        try {
            CertificateID id =
                    new CertificateID(
                            new JcaDigestCalculatorProviderBuilder()
                                    .build()
                                    .get(CertificateID.HASH_SHA1),
                            new JcaX509CertificateHolder(issuer),
                            cert.getSerialNumber());
            OCSPReq request = new OCSPReqBuilder().addRequest(id).build();
            for (String url : urls) {
                byte[] body = post(url, request.getEncoded());
                if (body != null && coversCertificate(body, id)) {
                    return body;
                }
            }
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("OCSP request failed: " + e.getMessage(), e);
        }
        return null;
    }

    @Override
    public byte[] fetchCrl(X509Certificate cert) throws IOException {
        for (String url : distributionPoints(cert)) {
            byte[] body = get(url);
            if (body == null) {
                continue;
            }
            try {
                CertificateFactory.getInstance("X.509").generateCRL(new ByteArrayInputStream(body));
                return body;
            } catch (GeneralSecurityException e) {
                log.warn("Ignoring unparseable CRL from {}: {}", url, e.getMessage());
            }
        }
        return null;
    }

    @Override
    public X509Certificate fetchIssuer(X509Certificate cert) throws IOException {
        for (String url : accessLocations(cert, X509ObjectIdentifiers.id_ad_caIssuers)) {
            byte[] body = get(url);
            if (body == null) {
                continue;
            }
            for (X509Certificate candidate : parseCertificates(body, url)) {
                if (candidate.getSubjectX500Principal().equals(cert.getIssuerX500Principal())) {
                    try {
                        cert.verify(candidate.getPublicKey());
                        return candidate;
                    } catch (GeneralSecurityException e) {
                        log.debug("Issuer candidate from {} did not sign the certificate", url);
                    }
                }
            }
        }
        return null;
    }

    // caIssuers serves a single DER certificate or a PKCS#7 certs-only bundle (.p7c, RFC 5280
    // 4.2.2.1); CertificateFactory reads both.
    private static Collection<X509Certificate> parseCertificates(byte[] body, String url) {
        List<X509Certificate> certs = new ArrayList<>();
        try {
            for (Certificate cert :
                    CertificateFactory.getInstance("X.509")
                            .generateCertificates(new ByteArrayInputStream(body))) {
                if (cert instanceof X509Certificate x509) {
                    certs.add(x509);
                }
            }
        } catch (GeneralSecurityException e) {
            log.warn("Ignoring unparseable issuer certificate from {}: {}", url, e.getMessage());
        }
        return certs;
    }

    private static boolean coversCertificate(byte[] body, CertificateID id) {
        try {
            OCSPResp response = new OCSPResp(body);
            if (response.getStatus() != OCSPResp.SUCCESSFUL
                    || !(response.getResponseObject() instanceof BasicOCSPResp basic)) {
                return false;
            }
            for (SingleResp single : basic.getResponses()) {
                if (single.getCertID().equals(id)) {
                    return true;
                }
            }
        } catch (Exception e) {
            log.warn("Ignoring unreadable OCSP response: {}", e.getMessage());
        }
        return false;
    }

    private byte[] post(String url, byte[] payload) throws IOException {
        URI uri = httpUri(url);
        if (uri == null) {
            return null;
        }
        HttpRequest request =
                HttpRequest.newBuilder(uri)
                        .timeout(TIMEOUT)
                        .header("Content-Type", "application/ocsp-request")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(payload))
                        .build();
        return send(request, url);
    }

    private byte[] get(String url) throws IOException {
        URI uri = httpUri(url);
        if (uri == null) {
            return null;
        }
        HttpRequest request = HttpRequest.newBuilder(uri).timeout(TIMEOUT).GET().build();
        return send(request, url);
    }

    private byte[] send(HttpRequest request, String url) throws IOException {
        try {
            HttpResponse<InputStream> response =
                    CLIENT.send(request, HttpResponse.BodyHandlers.ofInputStream());
            try (InputStream body = response.body()) {
                if (response.statusCode() != 200) {
                    log.warn(
                            "Revocation fetch from {} returned HTTP {}",
                            url,
                            response.statusCode());
                    return null;
                }
                byte[] bytes = body.readNBytes(MAX_RESPONSE_BYTES + 1);
                if (bytes.length > MAX_RESPONSE_BYTES) {
                    log.warn("Revocation response from {} exceeds the size limit", url);
                    return null;
                }
                return bytes;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted while fetching " + url, e);
        } catch (IOException e) {
            log.warn("Revocation fetch from {} failed: {}", url, e.getMessage());
            return null;
        }
    }

    private URI httpUri(String url) {
        URI uri;
        try {
            uri = URI.create(url);
        } catch (IllegalArgumentException e) {
            log.warn("Skipping malformed revocation URL {}", url);
            return null;
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            log.debug("Skipping revocation URL with unsupported scheme: {}", url);
            return null;
        }
        if (!isPermittedHost(uri.getHost()) || !urlPolicy.test(url)) {
            log.warn("Skipping revocation URL refused by the URL security policy: {}", url);
            return null;
        }
        return uri;
    }

    static boolean isPermittedHost(String host) {
        if (host == null || host.isBlank()) {
            return false;
        }
        InetAddress[] addresses;
        try {
            addresses = InetAddress.getAllByName(host);
        } catch (UnknownHostException e) {
            return false;
        }
        for (InetAddress address : addresses) {
            if (address.isLinkLocalAddress()
                    || address.isAnyLocalAddress()
                    || address.isMulticastAddress()
                    || address.equals(AWS_IPV6_METADATA)) {
                return false;
            }
        }
        return true;
    }

    private static InetAddress literalAddress(String literal) {
        try {
            return InetAddress.getByName(literal);
        } catch (UnknownHostException e) {
            throw new IllegalStateException(e);
        }
    }

    static List<String> accessLocations(X509Certificate cert, ASN1ObjectIdentifier method)
            throws IOException {
        byte[] ext = cert.getExtensionValue(Extension.authorityInfoAccess.getId());
        List<String> urls = new ArrayList<>();
        if (ext == null) {
            return urls;
        }
        AuthorityInformationAccess aia =
                AuthorityInformationAccess.getInstance(
                        ASN1Primitive.fromByteArray(ASN1OctetString.getInstance(ext).getOctets()));
        for (AccessDescription description : aia.getAccessDescriptions()) {
            if (description.getAccessMethod().equals(method)) {
                addUri(description.getAccessLocation(), urls);
            }
        }
        return urls;
    }

    static List<String> distributionPoints(X509Certificate cert) throws IOException {
        byte[] ext = cert.getExtensionValue(Extension.cRLDistributionPoints.getId());
        List<String> urls = new ArrayList<>();
        if (ext == null) {
            return urls;
        }
        CRLDistPoint points =
                CRLDistPoint.getInstance(
                        ASN1Primitive.fromByteArray(ASN1OctetString.getInstance(ext).getOctets()));
        for (DistributionPoint point : points.getDistributionPoints()) {
            DistributionPointName name = point.getDistributionPoint();
            if (name != null && name.getType() == DistributionPointName.FULL_NAME) {
                for (GeneralName general : GeneralNames.getInstance(name.getName()).getNames()) {
                    addUri(general, urls);
                }
            }
        }
        return urls;
    }

    private static void addUri(GeneralName name, List<String> urls) {
        if (name.getTagNo() == GeneralName.uniformResourceIdentifier) {
            urls.add(name.getName().toString());
        }
    }
}
