package stirling.software.SPDF.service;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import org.bouncycastle.asn1.ASN1EncodableVector;
import org.bouncycastle.asn1.ASN1Primitive;
import org.bouncycastle.asn1.DERSet;
import org.bouncycastle.asn1.cms.Attribute;
import org.bouncycastle.asn1.cms.AttributeTable;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.cert.X509CertificateHolder;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.cms.SignerInformationStore;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.tsp.TSPException;
import org.bouncycastle.tsp.TimeStampRequest;
import org.bouncycastle.tsp.TimeStampRequestGenerator;
import org.bouncycastle.tsp.TimeStampResponse;
import org.bouncycastle.tsp.TimeStampToken;
import org.springframework.stereotype.Service;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;

/**
 * RFC 3161 time-stamp authority client shared by the document timestamp tool and PAdES signing.
 *
 * <p>Only allowlisted URLs are contacted: the built-in presets, the configured default and the
 * administrator's {@code security.timestamp.customTsaUrls}. Redirects are refused and responses are
 * size-capped, so a request cannot be steered at an internal host or exhaust memory. Only a SHA-256
 * digest leaves the server.
 */
@Slf4j
@Service
public class TimestampAuthorityService {

    /** Built-in TSA presets with labels, served to the frontend through the app config. */
    public static final List<Map<String, String>> TSA_PRESETS =
            List.of(
                    Map.of("label", "DigiCert", "url", "http://timestamp.digicert.com"),
                    Map.of("label", "Sectigo", "url", "http://timestamp.sectigo.com"),
                    Map.of("label", "SSL.com", "url", "http://ts.ssl.com"),
                    Map.of("label", "FreeTSA", "url", "https://freetsa.org/tsr"),
                    Map.of("label", "MeSign", "url", "http://tsa.mesign.com"));

    private static final int MAX_RESPONSE_BYTES = 1024 * 1024;
    private static final SecureRandom RANDOM = new SecureRandom();

    /** How long to wait for a TSA. */
    public enum Patience {
        /** The caller asked for a timestamp, so give a slow server time. */
        REQUIRED(30_000, 30_000),
        /** Signing goes ahead without one, so an unreachable server must not hold it up. */
        OPTIONAL(5_000, 10_000);

        private final int connectMillis;
        private final int readMillis;

        Patience(int connectMillis, int readMillis) {
            this.connectMillis = connectMillis;
            this.readMillis = readMillis;
        }
    }

    private final ApplicationProperties applicationProperties;

    public TimestampAuthorityService(ApplicationProperties applicationProperties) {
        this.applicationProperties = applicationProperties;
    }

    /**
     * The allowlist entry matching {@code requested}, or the configured default when it is blank.
     * An exact match wins, so entries that differ only by query stay distinct; otherwise the first
     * entry equal after normalisation. Always returns the server's own entry rather than the
     * caller's string, so nothing the caller adds beyond what the match compares (a query, a
     * fragment) reaches the TSA.
     *
     * @throws IllegalArgumentException when the URL is not on the allowlist
     */
    public String resolveUrl(String requested) {
        ApplicationProperties.Security.Timestamp config =
                applicationProperties.getSecurity().getTimestamp();
        String url =
                requested != null && !requested.isBlank() ? requested : config.getDefaultTsaUrl();
        if (url == null || url.isBlank()) {
            throw new IllegalArgumentException(
                    "No time-stamp authority is configured (security.timestamp.defaultTsaUrl).");
        }
        Set<String> allowedUrls = allowedUrls(config);
        String exact = url.strip();
        for (String allowed : allowedUrls) {
            if (allowed.equals(exact)) {
                return allowed;
            }
        }
        String normalised = normalise(url);
        for (String allowed : allowedUrls) {
            if (normalise(allowed).equals(normalised)) {
                return allowed;
            }
        }
        throw new IllegalArgumentException(
                "TSA URL is not in the allowed list. Contact your administrator to add it"
                        + " via settings.yml (security.timestamp.customTsaUrls).");
    }

    /** Whether {@code requested} or the configured default names a TSA to resolve. */
    public boolean hasUrl(String requested) {
        String fallback = applicationProperties.getSecurity().getTimestamp().getDefaultTsaUrl();
        return (requested != null && !requested.isBlank())
                || (fallback != null && !fallback.isBlank());
    }

    /**
     * A timestamp token over the SHA-256 digest of {@code content}. A token whose signer fails
     * {@link #verifySigner} is refused when {@code strict}, and only logged otherwise.
     */
    public TimeStampToken timestamp(InputStream content, String tsaUrl, boolean strict)
            throws IOException {
        MessageDigest digest = sha256();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = content.read(buffer)) != -1) {
            digest.update(buffer, 0, read);
        }
        return timestampDigest(digest.digest(), tsaUrl, Patience.REQUIRED, strict);
    }

    /**
     * Adds a signature-time-stamp unsigned attribute (RFC 3161 appendix A) to every signer: the
     * token covers the signer's signature value, which turns a PAdES B-B signature into B-T.
     */
    public CMSSignedData addSignatureTimestamp(
            CMSSignedData signedData, String tsaUrl, Patience patience) throws IOException {
        List<SignerInformation> signers = new ArrayList<>();
        for (SignerInformation signer : signedData.getSignerInfos().getSigners()) {
            TimeStampToken token =
                    timestampDigest(sha256().digest(signer.getSignature()), tsaUrl, patience, true);
            AttributeTable unsigned = signer.getUnsignedAttributes();
            ASN1EncodableVector attributes =
                    unsigned != null ? unsigned.toASN1EncodableVector() : new ASN1EncodableVector();
            attributes.add(
                    new Attribute(
                            PKCSObjectIdentifiers.id_aa_signatureTimeStampToken,
                            new DERSet(ASN1Primitive.fromByteArray(token.getEncoded()))));
            signers.add(
                    SignerInformation.replaceUnsignedAttributes(
                            signer, new AttributeTable(attributes)));
        }
        return CMSSignedData.replaceSigners(signedData, new SignerInformationStore(signers));
    }

    private TimeStampToken timestampDigest(
            byte[] sha256Digest, String tsaUrl, Patience patience, boolean strict)
            throws IOException {
        TimeStampRequestGenerator generator = new TimeStampRequestGenerator();
        generator.setCertReq(true);
        TimeStampRequest request =
                generator.generate(
                        NISTObjectIdentifiers.id_sha256,
                        sha256Digest,
                        BigInteger.valueOf(RANDOM.nextLong() & Long.MAX_VALUE));
        byte[] responseBytes = post(resolveUrl(tsaUrl), request.getEncoded(), patience);
        try {
            TimeStampResponse response = new TimeStampResponse(responseBytes);
            response.validate(request);
            TimeStampToken token = response.getTimeStampToken();
            if (token == null) {
                throw new IOException(
                        "TSA server did not return a timestamp token. Status: "
                                + response.getStatus()
                                + (response.getStatusString() == null
                                        ? ""
                                        : " (" + response.getStatusString() + ")"));
            }
            try {
                verifySigner(token, tsaUrl);
            } catch (Exception e) {
                if (strict) {
                    throw e;
                }
                log.warn("Keeping a timestamp validators may reject: {}", e.getMessage());
            }
            log.info(
                    "RFC 3161 timestamp obtained from {} at {}",
                    tsaUrl,
                    token.getTimeStampInfo().getGenTime());
            return token;
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(
                    "Failed to obtain RFC 3161 timestamp from " + tsaUrl + ": " + e.getMessage(),
                    e);
        }
    }

    /**
     * Checks the token is signed by the timestamping certificate it carries (RFC 3161 2.3: critical
     * id-kp-timeStamping, valid at the token's time). Whether that certificate chains to a trusted
     * root is the validator's decision: allowlisted TSAs include ones outside the JVM trust store.
     */
    private static void verifySigner(TimeStampToken token, String tsaUrl) throws Exception {
        @SuppressWarnings("unchecked")
        Collection<X509CertificateHolder> matches =
                token.getCertificates().getMatches(token.getSID());
        if (matches.isEmpty()) {
            throw new IOException(
                    "TSA server " + tsaUrl + " did not include its signing certificate");
        }
        try {
            token.validate(
                    new JcaSimpleSignerInfoVerifierBuilder().build(matches.iterator().next()));
        } catch (TSPException e) {
            throw new IOException(
                    "TSA server " + tsaUrl + " returned an invalid timestamp: " + e.getMessage(),
                    e);
        }
    }

    private static byte[] post(String tsaUrl, byte[] body, Patience patience) throws IOException {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) URI.create(tsaUrl).toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setDoOutput(true);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/timestamp-query");
            connection.setConnectTimeout(patience.connectMillis);
            connection.setReadTimeout(patience.readMillis);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body);
            }
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                String error = readError(connection);
                throw new IOException(
                        "TSA server returned HTTP "
                                + status
                                + " for URL: "
                                + tsaUrl
                                + (error.isEmpty() ? "" : " - " + error));
            }
            try (InputStream in = connection.getInputStream()) {
                byte[] response = in.readNBytes(MAX_RESPONSE_BYTES);
                if (in.read() != -1) {
                    throw new IOException(
                            "TSA response exceeds maximum allowed size of "
                                    + MAX_RESPONSE_BYTES
                                    + " bytes");
                }
                return response;
            }
        } catch (IllegalArgumentException e) {
            throw new IOException("Invalid TSA URL: " + tsaUrl, e);
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private static Set<String> allowedUrls(ApplicationProperties.Security.Timestamp config) {
        Set<String> allowed = new LinkedHashSet<>();
        TSA_PRESETS.forEach(preset -> allowed.add(preset.get("url")));
        addIfHttp(allowed, config.getDefaultTsaUrl());
        if (config.getCustomTsaUrls() != null) {
            config.getCustomTsaUrls().forEach(url -> addIfHttp(allowed, url));
        }
        return allowed;
    }

    private static void addIfHttp(Set<String> allowed, String url) {
        if (url == null || url.isBlank()) {
            return;
        }
        String lower = url.strip().toLowerCase(Locale.ROOT);
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            allowed.add(url.strip());
        }
    }

    static String normalise(String url) {
        try {
            URI uri = URI.create(url.strip());
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            int port = uri.getPort();
            String path = uri.getPath() == null ? "" : uri.getPath();
            return scheme + "://" + host + (port == -1 ? "" : ":" + port) + path;
        } catch (Exception e) {
            return url.toLowerCase(Locale.ROOT);
        }
    }

    private static String readError(HttpURLConnection connection) {
        try (InputStream err = connection.getErrorStream()) {
            if (err == null) {
                return "";
            }
            return new String(err.readNBytes(2048), StandardCharsets.UTF_8).trim();
        } catch (IOException e) {
            return "";
        }
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is unavailable", e);
        }
    }
}
