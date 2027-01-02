package stirling.software.SPDF.pdf.signature;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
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

    // Built on first fetch: a client owns a selector thread, and B-B signing never needs one.
    private static final class ClientHolder {
        private static final HttpClient CLIENT =
                HttpClient.newBuilder()
                        .connectTimeout(TIMEOUT)
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .build();
    }

    private static final Duration DEADLINE = Duration.ofSeconds(20);

    // CAs publish one or two locations; a crafted certificate must not queue dozens of fetches.
    private static final int MAX_URLS_PER_LOOKUP = 3;

    private final Predicate<String> urlPolicy;
    private final Duration deadline;
    // System.nanoTime() at which the whole lookup is out of time; null when only fetches are timed.
    private final Long expiresAt;

    public HttpRevocationSource(Predicate<String> urlPolicy) {
        this(urlPolicy, DEADLINE);
    }

    /**
     * @param deadline the most one exchange may take, body included: the request timeout only
     *     covers the wait for headers, so a responder that stalls mid-body would otherwise block
     *     signing indefinitely
     */
    HttpRevocationSource(Predicate<String> urlPolicy, Duration deadline) {
        this(urlPolicy, deadline, null);
    }

    private HttpRevocationSource(Predicate<String> urlPolicy, Duration deadline, Long expiresAt) {
        this.urlPolicy = urlPolicy;
        this.deadline = deadline;
        this.expiresAt = expiresAt;
    }

    @Override
    public RevocationSource within(Duration budget) {
        return new HttpRevocationSource(urlPolicy, deadline, System.nanoTime() + budget.toNanos());
    }

    private long remainingMillis() {
        long perFetch = deadline.toMillis();
        return expiresAt == null
                ? perFetch
                : Math.min(perFetch, (expiresAt - System.nanoTime()) / 1_000_000);
    }

    @Override
    public byte[] fetchOcsp(X509Certificate cert, X509Certificate issuer, Predicate<byte[]> accept)
            throws IOException {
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
            for (URI url : fetchable(urls)) {
                byte[] body = post(url, request.getEncoded());
                if (body != null && coversCertificate(body, id) && accept.test(body)) {
                    return body;
                }
            }
        } catch (IOException | RuntimeException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("OCSP request failed: " + e.getMessage(), e);
        }
        return null;
    }

    @Override
    public byte[] fetchCrl(X509Certificate cert, Predicate<byte[]> accept) throws IOException {
        return fetchCrl(distributionPoints(cert), accept);
    }

    @Override
    public byte[] fetchReasonLimitedCrl(X509Certificate cert, Predicate<byte[]> accept)
            throws IOException {
        return fetchCrl(reasonLimitedDistributionPoints(cert), accept);
    }

    private byte[] fetchCrl(List<String> urls, Predicate<byte[]> accept) throws IOException {
        for (URI url : fetchable(urls)) {
            byte[] body = get(url);
            if (body == null) {
                continue;
            }
            try {
                CertificateFactory.getInstance("X.509").generateCRL(new ByteArrayInputStream(body));
            } catch (GeneralSecurityException e) {
                log.warn("Ignoring unparseable CRL from {}: {}", url, e.getMessage());
                continue;
            }
            if (accept.test(body)) {
                return body;
            }
        }
        return null;
    }

    @Override
    public X509Certificate fetchIssuer(X509Certificate cert) throws IOException {
        for (URI url : fetchable(accessLocations(cert, X509ObjectIdentifiers.id_ad_caIssuers))) {
            byte[] body = get(url);
            if (body == null) {
                continue;
            }
            for (X509Certificate candidate : parseCertificates(body, url.toString())) {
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

    private byte[] post(URI uri, byte[] payload) throws IOException {
        HttpRequest request =
                HttpRequest.newBuilder(uri)
                        .timeout(TIMEOUT)
                        .header("Content-Type", "application/ocsp-request")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(payload))
                        .build();
        return send(request, uri);
    }

    private byte[] get(URI uri) throws IOException {
        HttpRequest request = HttpRequest.newBuilder(uri).timeout(TIMEOUT).GET().build();
        return send(request, uri);
    }

    private byte[] send(HttpRequest request, URI url) throws IOException {
        long timeLimit = remainingMillis();
        if (timeLimit <= 0) {
            log.warn("Out of time for revocation data, skipping {}", url);
            return null;
        }
        CompletableFuture<HttpResponse<byte[]>> exchange =
                ClientHolder.CLIENT.sendAsync(
                        request,
                        info ->
                                info.statusCode() == 200
                                        ? new CappedBody(MAX_RESPONSE_BYTES)
                                        : new DiscardedBody());
        try {
            HttpResponse<byte[]> response = exchange.get(timeLimit, TimeUnit.MILLISECONDS);
            if (response.statusCode() != 200) {
                log.warn("Revocation fetch from {} returned HTTP {}", url, response.statusCode());
                return null;
            }
            return response.body();
        } catch (TimeoutException e) {
            exchange.cancel(true);
            log.warn("Revocation fetch from {} took longer than {} ms", url, timeLimit);
            return null;
        } catch (ExecutionException e) {
            log.warn("Revocation fetch from {} failed: {}", url, e.getCause().getMessage());
            return null;
        } catch (InterruptedException e) {
            exchange.cancel(true);
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted while fetching " + url, e);
        }
    }

    /** Drops a rejected response at its headers instead of waiting for, or reading, its body. */
    private static final class DiscardedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final CompletableFuture<byte[]> result = CompletableFuture.completedFuture(null);

        @Override
        public CompletionStage<byte[]> getBody() {
            return result;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            subscription.cancel();
        }

        @Override
        public void onNext(List<ByteBuffer> items) {}

        @Override
        public void onError(Throwable throwable) {}

        @Override
        public void onComplete() {}
    }

    /** Collects a response body, failing once it passes {@code limit} bytes. */
    private static final class CappedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final int limit;
        private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        private final CompletableFuture<byte[]> result = new CompletableFuture<>();
        private Flow.Subscription subscription;

        CappedBody(int limit) {
            this.limit = limit;
        }

        @Override
        public CompletionStage<byte[]> getBody() {
            return result;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            subscription.request(Long.MAX_VALUE);
        }

        @Override
        public void onNext(List<ByteBuffer> items) {
            for (ByteBuffer item : items) {
                byte[] chunk = new byte[item.remaining()];
                item.get(chunk);
                buffer.writeBytes(chunk);
            }
            if (buffer.size() > limit) {
                subscription.cancel();
                result.completeExceptionally(
                        new IOException("response exceeds " + limit + " bytes"));
            }
        }

        @Override
        public void onError(Throwable throwable) {
            result.completeExceptionally(throwable);
        }

        @Override
        public void onComplete() {
            result.complete(buffer.toByteArray());
        }
    }

    /** The first locations this source may contact, so skipped ones do not use up the cap. */
    private List<URI> fetchable(List<String> urls) {
        List<URI> fetchable = new ArrayList<>();
        for (String url : urls) {
            // Checked per URL because the policy resolves the host, which can itself be slow.
            if (fetchable.size() == MAX_URLS_PER_LOOKUP || remainingMillis() <= 0) {
                break;
            }
            URI uri = httpUri(url);
            if (uri != null) {
                fetchable.add(uri);
            }
        }
        return fetchable;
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

    /**
     * The certificate's CRL locations whose CRLs cover every revocation reason and come from its
     * issuer. Points limited to some reasons or naming another CRL issuer are left out: their CRL
     * can omit a revoked certificate (RFC 5280 4.2.1.13, 6.3.3).
     */
    static List<String> distributionPoints(X509Certificate cert) throws IOException {
        return distributionPoints(cert, false);
    }

    /** The certificate's CRL locations limited to some reasons, from its issuer. */
    static List<String> reasonLimitedDistributionPoints(X509Certificate cert) throws IOException {
        return distributionPoints(cert, true);
    }

    private static List<String> distributionPoints(X509Certificate cert, boolean reasonLimited)
            throws IOException {
        List<String> urls = new ArrayList<>();
        for (DistributionPoint point : declaredDistributionPoints(cert)) {
            if ((point.getReasons() != null) != reasonLimited || point.getCRLIssuer() != null) {
                continue;
            }
            DistributionPointName name = point.getDistributionPoint();
            if (name != null && name.getType() == DistributionPointName.FULL_NAME) {
                for (GeneralName general : GeneralNames.getInstance(name.getName()).getNames()) {
                    addUri(general, urls);
                }
            }
        }
        return urls;
    }

    static List<DistributionPoint> declaredDistributionPoints(X509Certificate cert)
            throws IOException {
        byte[] ext = cert.getExtensionValue(Extension.cRLDistributionPoints.getId());
        if (ext == null) {
            return List.of();
        }
        return List.of(
                CRLDistPoint.getInstance(
                                ASN1Primitive.fromByteArray(
                                        ASN1OctetString.getInstance(ext).getOctets()))
                        .getDistributionPoints());
    }

    private static void addUri(GeneralName name, List<String> urls) {
        if (name.getTagNo() == GeneralName.uniformResourceIdentifier) {
            urls.add(name.getName().toString());
        }
    }
}
