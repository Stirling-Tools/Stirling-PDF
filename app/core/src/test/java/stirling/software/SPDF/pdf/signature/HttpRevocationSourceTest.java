package stirling.software.SPDF.pdf.signature;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetSocketAddress;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Predicate;

import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.AccessDescription;
import org.bouncycastle.asn1.x509.AuthorityInformationAccess;
import org.bouncycastle.asn1.x509.CRLDistPoint;
import org.bouncycastle.asn1.x509.DistributionPoint;
import org.bouncycastle.asn1.x509.DistributionPointName;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.GeneralName;
import org.bouncycastle.asn1.x509.GeneralNames;
import org.bouncycastle.asn1.x509.X509ObjectIdentifiers;
import org.bouncycastle.cert.X509v2CRLBuilder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.sun.net.httpserver.HttpServer;

class HttpRevocationSourceTest {

    private static final X500Name ISSUER = new X500Name("CN=Revocation Test CA");

    private static HttpServer server;
    private static String base;
    private static KeyPair issuerKey;
    private static X509Certificate issuer;
    private static byte[] crl;
    private static final ConcurrentHashMap<String, AtomicInteger> hits = new ConcurrentHashMap<>();
    private static final CountDownLatch releaseStalledBodies = new CountDownLatch(1);

    private static final Predicate<byte[]> ANY = body -> true;

    private final HttpRevocationSource source = new HttpRevocationSource(url -> true);

    @BeforeAll
    static void start() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        issuerKey = generator.generateKeyPair();
        issuer = certificate(ISSUER, issuerKey, List.of(), List.of());
        X509v2CRLBuilder crlBuilder = new X509v2CRLBuilder(ISSUER, new Date());
        crlBuilder.setNextUpdate(new Date(System.currentTimeMillis() + 86_400_000L));
        crl =
                crlBuilder
                        .build(
                                new JcaContentSignerBuilder("SHA256withECDSA")
                                        .build(issuerKey.getPrivate()))
                        .getEncoded();

        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        base = "http://127.0.0.1:" + server.getAddress().getPort();
        server.createContext("/crl", exchange -> reply(exchange, 200, crl));
        server.createContext("/error", exchange -> reply(exchange, 500, crl));
        server.createContext(
                "/huge", exchange -> reply(exchange, 200, new byte[4 * 1024 * 1024 + 1]));
        server.createContext("/stall", exchange -> stall(exchange, 200));
        server.createContext("/unavailable-stall", exchange -> stall(exchange, 503));
        server.createContext("/crl-mirror", exchange -> reply(exchange, 200, crl));
        server.setExecutor(Executors.newCachedThreadPool());
        server.start();
    }

    @AfterAll
    static void stop() {
        releaseStalledBodies.countDown();
        server.stop(0);
    }

    private static void stall(com.sun.net.httpserver.HttpExchange exchange, int status)
            throws IOException {
        exchange.getRequestBody().readAllBytes();
        exchange.sendResponseHeaders(status, 0);
        OutputStream out = exchange.getResponseBody();
        out.write(Arrays.copyOf(crl, 16));
        out.flush();
        hits.computeIfAbsent(
                        exchange.getRequestURI().getPath() + "#stalled", k -> new AtomicInteger())
                .incrementAndGet();
        try {
            releaseStalledBodies.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        exchange.close();
    }

    private static void reply(com.sun.net.httpserver.HttpExchange exchange, int status, byte[] body)
            throws IOException {
        hits.computeIfAbsent(exchange.getRequestURI().getPath(), k -> new AtomicInteger())
                .incrementAndGet();
        exchange.getRequestBody().readAllBytes();
        exchange.sendResponseHeaders(status, body.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(body);
        }
    }

    private static int hitsOn(String path) {
        AtomicInteger count = hits.get(path);
        return count == null ? 0 : count.get();
    }

    private static X509Certificate certificate(
            X500Name subject, KeyPair subjectKey, List<String> ocspUrls, List<String> crlUrls)
            throws Exception {
        long now = System.currentTimeMillis();
        JcaX509v3CertificateBuilder builder =
                new JcaX509v3CertificateBuilder(
                        ISSUER,
                        BigInteger.valueOf(now),
                        new Date(now - 60_000),
                        new Date(now + 86_400_000L),
                        subject,
                        subjectKey.getPublic());
        if (!ocspUrls.isEmpty()) {
            List<AccessDescription> access = new ArrayList<>();
            for (String url : ocspUrls) {
                access.add(
                        new AccessDescription(
                                X509ObjectIdentifiers.id_ad_ocsp,
                                new GeneralName(GeneralName.uniformResourceIdentifier, url)));
            }
            builder.addExtension(
                    Extension.authorityInfoAccess,
                    false,
                    new AuthorityInformationAccess(access.toArray(new AccessDescription[0])));
        }
        if (!crlUrls.isEmpty()) {
            List<DistributionPoint> points = new ArrayList<>();
            for (String url : crlUrls) {
                points.add(
                        new DistributionPoint(
                                new DistributionPointName(
                                        new GeneralNames(
                                                new GeneralName(
                                                        GeneralName.uniformResourceIdentifier,
                                                        url))),
                                null,
                                null));
            }
            builder.addExtension(
                    Extension.cRLDistributionPoints,
                    false,
                    new CRLDistPoint(points.toArray(new DistributionPoint[0])));
        }
        return new JcaX509CertificateConverter()
                .getCertificate(
                        builder.build(
                                new JcaContentSignerBuilder("SHA256withECDSA")
                                        .build(issuerKey.getPrivate())));
    }

    private static X509Certificate leaf(List<String> ocspUrls, List<String> crlUrls)
            throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        return certificate(
                new X500Name("CN=Revocation Test Leaf"),
                generator.generateKeyPair(),
                ocspUrls,
                crlUrls);
    }

    @Test
    @DisplayName("non-http URLs are skipped and the next http distribution point is used")
    void skipsUnsupportedSchemes() throws Exception {
        X509Certificate cert =
                leaf(
                        List.of("ldap://ldap.example/ocsp", "file:///etc/passwd"),
                        List.of(
                                "ldap://ldap.example/cn=CA?certificateRevocationList",
                                "file:///etc/passwd",
                                base + "/crl"));
        int before = hitsOn("/crl");

        assertThat(source.fetchOcsp(cert, issuer, ANY)).isNull();
        byte[] fetched = source.fetchCrl(cert, ANY);

        assertThat(fetched).isEqualTo(crl);
        assertThat(hitsOn("/crl") - before).isEqualTo(1);
    }

    @Test
    @DisplayName("a response over the size limit is discarded")
    void sizeCap() throws Exception {
        X509Certificate cert = leaf(List.of(), List.of(base + "/huge"));
        assertThat(source.fetchCrl(cert, ANY)).isNull();
        assertThat(hitsOn("/huge")).isPositive();
    }

    @Test
    @DisplayName("a responder that stalls mid-body is abandoned at the deadline")
    void stalledBodyHitsDeadline() throws Exception {
        HttpRevocationSource bounded =
                new HttpRevocationSource(url -> true, Duration.ofMillis(500));
        X509Certificate cert = leaf(List.of(), List.of(base + "/stall"));
        int stalledBefore = hitsOn("/stall#stalled");

        long started = System.nanoTime();
        assertThat(bounded.fetchCrl(cert, ANY)).isNull();
        Duration elapsed = Duration.ofNanos(System.nanoTime() - started);

        assertThat(hitsOn("/stall#stalled") - stalledBefore)
                .as("the server sent part of the body before stalling")
                .isEqualTo(1);
        assertThat(elapsed).isGreaterThanOrEqualTo(Duration.ofMillis(500));
        assertThat(elapsed).isLessThan(Duration.ofSeconds(5));
    }

    @Test
    @DisplayName("a budget covers every fetch together, and nothing is contacted once it is spent")
    void budgetCoversAllFetches() throws Exception {
        RevocationSource budgeted = source.within(Duration.ofMillis(500));
        X509Certificate stalls = leaf(List.of(), List.of(base + "/stall", base + "/crl"));
        int crlBefore = hitsOn("/crl");

        long started = System.nanoTime();
        assertThat(budgeted.fetchCrl(stalls, ANY)).isNull();
        assertThat(budgeted.fetchCrl(leaf(List.of(), List.of(base + "/crl")), ANY)).isNull();

        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(5));
        assertThat(hitsOn("/crl")).isEqualTo(crlBefore);
        assertThat(source.fetchCrl(leaf(List.of(), List.of(base + "/crl")), ANY)).isEqualTo(crl);
    }

    @Test
    @DisplayName("a rejected status is dropped at its headers, without waiting for the body")
    void rejectedStatusSkipsBody() throws Exception {
        HttpRevocationSource bounded =
                new HttpRevocationSource(url -> true, Duration.ofSeconds(10));
        X509Certificate cert = leaf(List.of(), List.of(base + "/unavailable-stall", base + "/crl"));

        long started = System.nanoTime();
        assertThat(bounded.fetchCrl(cert, ANY)).isEqualTo(crl);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    @DisplayName("evidence the caller rejects is passed over for the next distribution point")
    void rejectedEvidenceTriesNextUrl() throws Exception {
        X509Certificate cert = leaf(List.of(), List.of(base + "/crl", base + "/crl-mirror"));
        int mirrorBefore = hitsOn("/crl-mirror");
        AtomicInteger offered = new AtomicInteger();

        byte[] fetched = source.fetchCrl(cert, body -> offered.incrementAndGet() > 1);

        assertThat(fetched).isEqualTo(crl);
        assertThat(offered).hasValue(2);
        assertThat(hitsOn("/crl-mirror") - mirrorBefore).isEqualTo(1);
    }

    @Test
    @DisplayName("a certificate listing many locations gets only the first few fetched")
    void capsLocationsPerLookup() throws Exception {
        X509Certificate cert =
                leaf(
                        List.of(),
                        List.of(
                                "ldap://ldap.example/crl",
                                base + "/error?1",
                                base + "/error?2",
                                base + "/error?3",
                                base + "/crl"));
        int errorsBefore = hitsOn("/error");
        int crlBefore = hitsOn("/crl");

        assertThat(source.fetchCrl(cert, ANY)).isNull();
        assertThat(hitsOn("/error") - errorsBefore).isEqualTo(3);
        assertThat(hitsOn("/crl") - crlBefore).isZero();
    }

    @Test
    @DisplayName("a non-200 response is ignored and the next URL is tried")
    void nonOkStatus() throws Exception {
        X509Certificate cert =
                leaf(List.of(base + "/error"), List.of(base + "/error", base + "/crl"));
        assertThat(source.fetchOcsp(cert, issuer, ANY)).isNull();
        assertThat(source.fetchCrl(cert, ANY)).isEqualTo(crl);
    }

    @Test
    @DisplayName("a certificate without an OCSP responder falls back to its CRL")
    void crlWhenNoOcsp() throws Exception {
        X509Certificate cert = leaf(List.of(), List.of(base + "/crl"));
        assertThat(source.fetchOcsp(cert, issuer, ANY)).isNull();
        byte[] fetched = source.fetchCrl(cert, ANY);
        assertThat(
                        CertificateFactory.getInstance("X.509")
                                .generateCRL(new java.io.ByteArrayInputStream(fetched)))
                .isNotNull();
    }

    @Test
    @DisplayName("hosts on link-local or cloud metadata addresses are never contacted")
    void refusesMetadataHosts() throws Exception {
        X509Certificate cert =
                leaf(
                        List.of("http://169.254.169.254/ocsp", "http://[fd00:ec2::254]/ocsp"),
                        List.of(
                                "http://169.254.169.254/latest/meta-data/",
                                "http://[fe80::1]/crl",
                                "http://0.0.0.0/crl",
                                "http://224.0.0.1/crl",
                                base + "/crl"));

        assertThat(source.fetchOcsp(cert, issuer, ANY)).isNull();
        assertThat(source.fetchCrl(cert, ANY)).isEqualTo(crl);
    }

    @Test
    @DisplayName("loopback and private hosts stay allowed for in-house CAs")
    void allowsPrivateHosts() {
        assertThat(HttpRevocationSource.isPermittedHost("127.0.0.1")).isTrue();
        assertThat(HttpRevocationSource.isPermittedHost("10.1.2.3")).isTrue();
        assertThat(HttpRevocationSource.isPermittedHost("169.254.169.254")).isFalse();
        assertThat(HttpRevocationSource.isPermittedHost("fd00:ec2::254")).isFalse();
        assertThat(HttpRevocationSource.isPermittedHost(null)).isFalse();
    }
}
