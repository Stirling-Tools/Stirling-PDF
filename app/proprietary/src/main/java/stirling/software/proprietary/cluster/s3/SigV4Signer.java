package stirling.software.proprietary.cluster.s3;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.TreeMap;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Minimal AWS SigV4 signer for S3 (replaces the AWS SDK's auth stack).
 *
 * <p>Contract: paths and query pairs are passed DECODED (raw object key / raw parameter values).
 * The signer percent-encodes exactly once, per segment for the path. S3 mode is
 * normalizePath=false: dot segments, "//" and trailing slashes are preserved verbatim (S3 does not
 * normalize URI paths). Validated against the AWS SigV4 test suite (38/38 vectors) and a
 * strict-verifier S3 server during the spike that produced this class.
 */
public final class SigV4Signer {

    public record Credentials(String accessKey, String secretKey, String sessionToken) {
        public Credentials(String accessKey, String secretKey) {
            this(accessKey, secretKey, null);
        }
    }

    /** One decoded header occurrence; duplicates allowed, order matters. */
    public record Header(String name, String value) {}

    /** One decoded query pair; value may be null (renders as "name="). */
    public record QueryParam(String name, String value) {}

    public record Signed(
            String canonicalRequest,
            String stringToSign,
            String signature,
            String signedHeaders,
            String payloadHash) {}

    public record HeaderResult(Signed signed, String authorizationHeader) {}

    public record PresignResult(Signed signed, String canonicalQuery, String url) {}

    private static final DateTimeFormatter AMZ_DATE =
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC);
    private static final DateTimeFormatter DATE_STAMP =
            DateTimeFormatter.ofPattern("yyyyMMdd").withZone(ZoneOffset.UTC);
    private static final char[] HEX = "0123456789ABCDEF".toCharArray();

    private final Credentials credentials;
    private final String region;
    private final String service;
    private final boolean normalizePath;

    public SigV4Signer(
            Credentials credentials, String region, String service, boolean normalizePath) {
        this.credentials = credentials;
        this.region = region;
        this.service = service;
        this.normalizePath = normalizePath;
    }

    /** S3 production configuration: service "s3", no path normalization. */
    public static SigV4Signer forS3(Credentials credentials, String region) {
        return new SigV4Signer(credentials, region, "s3", false);
    }

    /**
     * Signs every header in {@code headers} (duplicates comma-joined in order), plus x-amz-date,
     * x-amz-security-token (when a token exists), and x-amz-content-sha256 when {@code
     * includeContentSha256} is set. {@code payloadHash} is the hex SHA-256 of the request payload,
     * precomputed by the caller (streaming uploads cannot hand over a byte[]).
     */
    public HeaderResult signHeader(
            String method,
            String rawPath,
            List<QueryParam> query,
            List<Header> headers,
            String payloadHash,
            Instant now,
            boolean includeContentSha256) {
        List<Header> all = new ArrayList<>(headers);
        all.add(new Header("x-amz-date", AMZ_DATE.format(now)));
        if (credentials.sessionToken() != null) {
            all.add(new Header("x-amz-security-token", credentials.sessionToken()));
        }
        if (includeContentSha256) {
            all.add(new Header("x-amz-content-sha256", payloadHash));
        }
        CanonHeaders canon = canonicalHeaders(all);
        String canonicalRequest =
                method
                        + "\n"
                        + canonicalUri(rawPath)
                        + "\n"
                        + canonicalQuery(query)
                        + "\n"
                        + canon.text()
                        + "\n"
                        + canon.signedHeaders()
                        + "\n"
                        + payloadHash;
        Signed signed = finish(canonicalRequest, now, payloadHash, canon.signedHeaders());
        String scope = scopeOf(now);
        String authorization =
                "AWS4-HMAC-SHA256 Credential="
                        + credentials.accessKey()
                        + "/"
                        + scope
                        + ", SignedHeaders="
                        + canon.signedHeaders()
                        + ", Signature="
                        + signed.signature();
        return new HeaderResult(signed, authorization);
    }

    /** Convenience overload hashing an in-memory body. */
    public HeaderResult signHeader(
            String method,
            String rawPath,
            List<QueryParam> query,
            List<Header> headers,
            byte[] body,
            Instant now,
            boolean includeContentSha256) {
        return signHeader(
                method,
                rawPath,
                query,
                headers,
                sha256Hex(body == null ? new byte[0] : body),
                now,
                includeContentSha256);
    }

    /**
     * Query-parameter signing. Signed headers are exactly {@code headers} (x-amz-date / token
     * travel as query parameters, not headers). {@code unsignedPayload} selects the S3 presign
     * convention ("UNSIGNED-PAYLOAD").
     */
    public PresignResult presign(
            String method,
            String rawPath,
            List<QueryParam> query,
            List<Header> headers,
            Instant now,
            long expiresSeconds,
            boolean unsignedPayload) {
        String payloadHash = unsignedPayload ? "UNSIGNED-PAYLOAD" : sha256Hex(new byte[0]);
        CanonHeaders canon = canonicalHeaders(headers);
        List<QueryParam> allQuery = new ArrayList<>(query);
        allQuery.add(new QueryParam("X-Amz-Algorithm", "AWS4-HMAC-SHA256"));
        allQuery.add(
                new QueryParam("X-Amz-Credential", credentials.accessKey() + "/" + scopeOf(now)));
        allQuery.add(new QueryParam("X-Amz-Date", AMZ_DATE.format(now)));
        allQuery.add(new QueryParam("X-Amz-Expires", Long.toString(expiresSeconds)));
        if (credentials.sessionToken() != null) {
            allQuery.add(new QueryParam("X-Amz-Security-Token", credentials.sessionToken()));
        }
        allQuery.add(new QueryParam("X-Amz-SignedHeaders", canon.signedHeaders()));
        String canonicalQuery = canonicalQuery(allQuery);
        String canonicalRequest =
                method
                        + "\n"
                        + canonicalUri(rawPath)
                        + "\n"
                        + canonicalQuery
                        + "\n"
                        + canon.text()
                        + "\n"
                        + canon.signedHeaders()
                        + "\n"
                        + payloadHash;
        Signed signed = finish(canonicalRequest, now, payloadHash, canon.signedHeaders());
        String url =
                canonicalUri(rawPath)
                        + "?"
                        + canonicalQuery
                        + "&X-Amz-Signature="
                        + signed.signature();
        return new PresignResult(signed, canonicalQuery, url);
    }

    /** Segment-encode the decoded path once; S3 mode preserves everything. */
    public String canonicalUri(String rawPath) {
        String path = (rawPath == null || rawPath.isEmpty()) ? "/" : rawPath;
        List<String> segments = new ArrayList<>(List.of(path.split("/", -1)));
        if (normalizePath) {
            segments = normalizeSegments(segments);
        }
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < segments.size(); i++) {
            if (i > 0) {
                out.append('/');
            }
            out.append(uriEncode(segments.get(i)));
        }
        String uri = out.toString();
        return uri.isEmpty() ? "/" : uri;
    }

    private static List<String> normalizeSegments(List<String> segments) {
        List<String> out = new ArrayList<>();
        boolean trailingSlash = false;
        for (int i = 1; i < segments.size(); i++) { // skip leading empty (root slash)
            String seg = segments.get(i);
            boolean last = i == segments.size() - 1;
            if (seg.isEmpty() || seg.equals(".")) {
                if (last) {
                    trailingSlash = true;
                }
            } else if (seg.equals("..")) {
                if (!out.isEmpty()) {
                    out.remove(out.size() - 1);
                }
                if (last) {
                    trailingSlash = true;
                }
            } else {
                out.add(seg);
            }
        }
        List<String> result = new ArrayList<>();
        result.add("");
        result.addAll(out);
        if (trailingSlash && !out.isEmpty()) {
            result.add("");
        }
        return result;
    }

    /** Sort by encoded name, then encoded value; empty/null value renders "name=". */
    public static String canonicalQuery(List<QueryParam> query) {
        List<String[]> encoded = new ArrayList<>();
        if (query != null) {
            for (QueryParam p : query) {
                encoded.add(
                        new String[] {
                            uriEncode(p.name()), uriEncode(p.value() == null ? "" : p.value())
                        });
            }
        }
        encoded.sort(
                (a, b) -> {
                    int byName = a[0].compareTo(b[0]);
                    return byName != 0 ? byName : a[1].compareTo(b[1]);
                });
        StringBuilder out = new StringBuilder();
        for (String[] p : encoded) {
            if (out.length() > 0) {
                out.append('&');
            }
            out.append(p[0]).append('=').append(p[1]);
        }
        return out.toString();
    }

    private record CanonHeaders(String text, String signedHeaders) {}

    /**
     * Lowercase names, sorted; values trimmed, internal space runs collapsed, duplicates
     * comma-joined in arrival order.
     */
    private static CanonHeaders canonicalHeaders(List<Header> headers) {
        TreeMap<String, String> byName = new TreeMap<>();
        for (Header h : headers) {
            String name = h.name().trim().toLowerCase(Locale.ROOT);
            String value = collapseSpaces(h.value() == null ? "" : h.value());
            byName.merge(name, value, (existing, next) -> existing + "," + next);
        }
        StringBuilder text = new StringBuilder();
        for (var e : byName.entrySet()) {
            text.append(e.getKey()).append(':').append(e.getValue()).append('\n');
        }
        return new CanonHeaders(text.toString(), String.join(";", byName.keySet()));
    }

    private static String collapseSpaces(String value) {
        String trimmed = value.trim();
        StringBuilder out = new StringBuilder(trimmed.length());
        boolean inSpaceRun = false;
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c == ' ') {
                if (!inSpaceRun) {
                    out.append(' ');
                }
                inSpaceRun = true;
            } else {
                out.append(c);
                inSpaceRun = false;
            }
        }
        return out.toString();
    }

    /** RFC 3986 unreserved bytes pass through; everything else %HH (uppercase, UTF-8). */
    public static String uriEncode(String s) {
        StringBuilder out = new StringBuilder(s.length());
        for (byte b : s.getBytes(StandardCharsets.UTF_8)) {
            int c = b & 0xFF;
            boolean unreserved =
                    (c >= 'A' && c <= 'Z')
                            || (c >= 'a' && c <= 'z')
                            || (c >= '0' && c <= '9')
                            || c == '-'
                            || c == '.'
                            || c == '_'
                            || c == '~';
            if (unreserved) {
                out.append((char) c);
            } else {
                out.append('%').append(HEX[c >>> 4]).append(HEX[c & 0xF]);
            }
        }
        return out.toString();
    }

    // ---- Signing ----------------------------------------------------------

    private String scopeOf(Instant now) {
        return DATE_STAMP.format(now) + "/" + region + "/" + service + "/aws4_request";
    }

    private Signed finish(
            String canonicalRequest, Instant now, String payloadHash, String signedHeaders) {
        String stringToSign =
                "AWS4-HMAC-SHA256\n"
                        + AMZ_DATE.format(now)
                        + "\n"
                        + scopeOf(now)
                        + "\n"
                        + sha256Hex(canonicalRequest.getBytes(StandardCharsets.UTF_8));
        String signature = HexFormat.of().formatHex(hmac(signingKey(now), stringToSign));
        return new Signed(canonicalRequest, stringToSign, signature, signedHeaders, payloadHash);
    }

    private byte[] signingKey(Instant now) {
        byte[] kDate =
                hmac(
                        ("AWS4" + credentials.secretKey()).getBytes(StandardCharsets.UTF_8),
                        DATE_STAMP.format(now));
        byte[] kRegion = hmac(kDate, region);
        byte[] kService = hmac(kRegion, service);
        return hmac(kService, "aws4_request");
    }

    public static String sha256Hex(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] hmac(byte[] key, String data) {
        return hmac(key, data.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] hmac(byte[] key, byte[] data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
