package stirling.software.proprietary.cluster.s3;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Supplier;
import java.util.zip.CRC32;

import javax.xml.parsers.DocumentBuilderFactory;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/**
 * Minimal S3 client over {@link HttpURLConnection} + {@link SigV4Signer}, replacing the AWS SDK
 * ({@code s3}, {@code url-connection-client} and their transitive auth/http stack, ~8 MiB).
 *
 * <p>Transport mirrors the SDK configuration it replaces (`UrlConnectionHttpClient`): fixed-length
 * streaming PUTs (no aws-chunked signing), payload SHA-256 computed in a first pass over the
 * supplier's stream so the second (send) pass can be signed and retried with a fresh stream — the
 * same reopen-per-attempt contract {@code S3StorageProvider} relied on with the SDK.
 *
 * <p>Not covered, by design: multipart upload (no call site used it), presigned upload, and
 * response-checksum validation (the config value is accepted and ignored — GET bodies are still
 * length-checked by the HTTP layer only).
 */
public class MiniS3Client implements AutoCloseable {

    /** Resolved credentials; {@code expiresAt} is null for static/env/file credentials. */
    public record Credentials(
            String accessKey, String secretKey, String sessionToken, Instant expiresAt) {
        public Credentials(String accessKey, String secretKey, String sessionToken) {
            this(accessKey, secretKey, sessionToken, null);
        }

        SigV4Signer.Credentials toSignerCredentials() {
            return new SigV4Signer.Credentials(accessKey, secretKey, sessionToken);
        }
    }

    @FunctionalInterface
    public interface StreamSupplier {
        InputStream open() throws IOException;
    }

    public record PutOptions(
            String contentType,
            Map<String, String> metadata,
            String ifNoneMatch,
            String objectLockMode,
            Instant objectLockRetainUntil) {
        public static PutOptions none() {
            return new PutOptions(null, Map.of(), null, null, null);
        }
    }

    public record PutResult(String eTag) {}

    public record GetResult(
            InputStream body, long contentLength, String contentType, String eTag) {}

    public record HeadResult(
            long contentLength,
            String contentType,
            String eTag,
            Instant lastModified,
            Map<String, String> metadata) {}

    public record S3ObjectInfo(String key, String eTag, long size, Instant lastModified) {}

    public record ListResult(
            List<S3ObjectInfo> contents, String nextContinuationToken, boolean isTruncated) {}

    private static final int MAX_PUT_ATTEMPTS = 3;
    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 120_000;
    private static final int BUFFER_SIZE = 64 * 1024;
    private static final DateTimeFormatter AMZ_DATE =
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC);
    private static final String EMPTY_BODY_SHA256 =
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    private final URI endpoint;
    private final String region;
    private final Supplier<Credentials> credentialsSupplier;
    private final boolean pathStyle;
    private final boolean sendChecksum;

    private volatile Credentials cachedCredentials;

    /**
     * @param endpoint custom endpoint, or null for AWS (https://s3.{@code region}.amazonaws.com)
     * @param credentialsSupplier resolves credentials (static, or the default chain); called lazily
     *     and re-called only when the cached credentials expire
     * @param pathStyle true for {@code {endpoint}/{bucket}/{key}}, false for virtual-hosted {@code
     *     {bucket}.{endpoint-host}/{key}}
     * @param sendChecksum when true, PUTs carry an {@code x-amz-checksum-crc32} header (the SDK's
     *     WHEN_SUPPORTED behaviour)
     */
    public MiniS3Client(
            URI endpoint,
            String region,
            Supplier<Credentials> credentialsSupplier,
            boolean pathStyle,
            boolean sendChecksum) {
        this.endpoint = endpoint;
        this.region = region;
        this.credentialsSupplier = credentialsSupplier;
        this.pathStyle = pathStyle;
        this.sendChecksum = sendChecksum;
    }

    // ---- PUT ----------------------------------------------------------------

    /**
     * Streams an object from the supplier. The supplier is reopened for the hashing pass and once
     * per send attempt (so a retry never needs mark/reset on the caller's stream).
     */
    public PutResult putObject(
            String bucket, String key, StreamSupplier supplier, PutOptions options)
            throws IOException {
        byte[] buffer = new byte[BUFFER_SIZE];
        Hashed hashed;
        try (InputStream in = supplier.open()) {
            hashed = hash(in, buffer);
        }
        return putWithRetries(
                bucket,
                key,
                () -> {
                    try {
                        return supplier.open();
                    } catch (IOException e) {
                        throw new java.io.UncheckedIOException(e);
                    }
                },
                hashed,
                options);
    }

    /** PUTs a local file; the file is reopened per attempt, hashing is a first pass over it. */
    public PutResult putObjectFile(String bucket, String key, Path file, PutOptions options)
            throws IOException {
        byte[] buffer = new byte[BUFFER_SIZE];
        Hashed hashed;
        try (InputStream in = Files.newInputStream(file)) {
            hashed = hash(in, buffer);
        }
        return putWithRetries(bucket, key, () -> Files.newInputStream(file), hashed, options);
    }

    private record Hashed(String sha256Hex, String crc32Base64, long length) {}

    private static Hashed hash(InputStream in, byte[] buffer) throws IOException {
        MessageDigest sha256;
        try {
            sha256 = MessageDigest.getInstance("SHA-256");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        CRC32 crc32 = new CRC32();
        long length = 0;
        int read;
        while ((read = in.read(buffer)) != -1) {
            sha256.update(buffer, 0, read);
            crc32.update(buffer, 0, read);
            length += read;
        }
        long value = crc32.getValue();
        byte[] be = {
            (byte) (value >>> 24), (byte) (value >>> 16), (byte) (value >>> 8), (byte) value
        };
        return new Hashed(
                HexFormat.of().formatHex(sha256.digest()),
                Base64.getEncoder().encodeToString(be),
                length);
    }

    private PutResult putWithRetries(
            String bucket, String key, StreamSupplier supplier, Hashed hashed, PutOptions options)
            throws IOException {
        IOException lastIo = null;
        for (int attempt = 1; attempt <= MAX_PUT_ATTEMPTS; attempt++) {
            try {
                return putOnce(bucket, key, supplier, hashed, options);
            } catch (S3Exception e) {
                // 501 (conditional write unsupported) and 412 (precondition) are caller signals,
                // never retryable here; other 5xx waits are handled by status check below.
                if (attempt == MAX_PUT_ATTEMPTS || !isRetryableStatus(e.statusCode())) {
                    throw e;
                }
                sleepBackoff(attempt);
            } catch (IOException e) {
                lastIo = e;
                if (attempt == MAX_PUT_ATTEMPTS) {
                    throw e;
                }
                sleepBackoff(attempt);
            }
        }
        throw lastIo != null ? lastIo : new IOException("PUT failed after retries");
    }

    private static boolean isRetryableStatus(int status) {
        return status == 408
                || status == 429
                || status == 500
                || status == 502
                || status == 503
                || status == 504;
    }

    private static void sleepBackoff(int attempt) throws IOException {
        try {
            Thread.sleep(200L << (attempt - 1));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted during S3 PUT retry backoff", e);
        }
    }

    private PutResult putOnce(
            String bucket, String key, StreamSupplier supplier, Hashed hashed, PutOptions options)
            throws IOException {
        Credentials creds = credentials();
        SigV4Signer signer = SigV4Signer.forS3(creds.toSignerCredentials(), region);
        URI uri = objectUri(bucket, key);
        String rawPath = rawPath(bucket, key);
        Instant now = Instant.now();

        List<SigV4Signer.Header> signingHeaders = new ArrayList<>();
        signingHeaders.add(new SigV4Signer.Header("host", uri.getAuthority()));
        if (options.contentType() != null) {
            signingHeaders.add(new SigV4Signer.Header("content-type", options.contentType()));
        }
        List<SigV4Signer.Header> extra = new ArrayList<>(signingHeaders);
        if (options.ifNoneMatch() != null) {
            extra.add(new SigV4Signer.Header("if-none-match", options.ifNoneMatch()));
        }
        if (options.objectLockMode() != null) {
            extra.add(new SigV4Signer.Header("x-amz-object-lock-mode", options.objectLockMode()));
        }
        if (options.objectLockRetainUntil() != null) {
            extra.add(
                    new SigV4Signer.Header(
                            "x-amz-object-lock-retain-until-date",
                            DateTimeFormatter.ISO_INSTANT.format(options.objectLockRetainUntil())));
        }
        if (options.metadata() != null) {
            for (var entry : options.metadata().entrySet()) {
                extra.add(new SigV4Signer.Header("x-amz-meta-" + entry.getKey(), entry.getValue()));
            }
        }
        if (sendChecksum) {
            extra.add(new SigV4Signer.Header("x-amz-checksum-crc32", hashed.crc32Base64()));
        }

        var signed =
                signer.signHeader("PUT", rawPath, List.of(), extra, hashed.sha256Hex(), now, true);

        HttpURLConnection conn = openConnection(uri.toString(), "PUT");
        conn.setDoOutput(true);
        conn.setFixedLengthStreamingMode(hashed.length());
        if (options.contentType() != null) {
            conn.setRequestProperty("Content-Type", options.contentType());
        }
        conn.setRequestProperty("Authorization", signed.authorizationHeader());
        conn.setRequestProperty("x-amz-date", AMZ_DATE.format(now));
        conn.setRequestProperty("x-amz-content-sha256", hashed.sha256Hex());
        if (sendChecksum) {
            conn.setRequestProperty("x-amz-checksum-crc32", hashed.crc32Base64());
        }
        if (creds.sessionToken() != null) {
            conn.setRequestProperty("x-amz-security-token", creds.sessionToken());
        }
        for (var header : extra) {
            String lower = header.name().toLowerCase(Locale.ROOT);
            if (lower.equals("host") || lower.equals("content-type")) {
                continue;
            }
            conn.setRequestProperty(header.name(), header.value());
        }

        byte[] buffer = new byte[BUFFER_SIZE];
        try (InputStream in = supplier.open();
                OutputStream out = conn.getOutputStream()) {
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
        } catch (IOException e) {
            conn.disconnect();
            throw e;
        }
        int status = conn.getResponseCode();
        if (status >= 200 && status < 300) {
            String eTag = conn.getHeaderField("ETag");
            conn.disconnect();
            return new PutResult(eTag);
        }
        throw errorFrom(conn, status);
    }

    // ---- GET / HEAD / DELETE / LIST -------------------------------------------

    /**
     * @param ifMatch ETag precondition (If-Match header), or null for none
     */
    public GetResult getObject(String bucket, String key, String ifMatch) throws IOException {
        Credentials creds = credentials();
        SigV4Signer signer = SigV4Signer.forS3(creds.toSignerCredentials(), region);
        URI uri = objectUri(bucket, key);
        List<SigV4Signer.Header> signingHeaders = new ArrayList<>();
        signingHeaders.add(new SigV4Signer.Header("host", uri.getAuthority()));
        List<SigV4Signer.Header> extra = new ArrayList<>(signingHeaders);
        if (ifMatch != null && !ifMatch.isBlank()) {
            extra.add(new SigV4Signer.Header("if-match", ifMatch));
        }
        var signed =
                signer.signHeader(
                        "GET",
                        rawPath(bucket, key),
                        List.of(),
                        extra,
                        EMPTY_BODY_SHA256,
                        Instant.now(),
                        false);

        HttpURLConnection conn = openConnection(uri.toString(), "GET");
        conn.setRequestProperty("Authorization", signed.authorizationHeader());
        conn.setRequestProperty("x-amz-date", AMZ_DATE.format(Instant.now()));
        if (creds.sessionToken() != null) {
            conn.setRequestProperty("x-amz-security-token", creds.sessionToken());
        }
        if (ifMatch != null && !ifMatch.isBlank()) {
            conn.setRequestProperty("If-Match", ifMatch);
        }
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            throw errorFrom(conn, status);
        }
        long length = parseLong(conn.getHeaderField("Content-Length"), -1);
        return new GetResult(
                conn.getInputStream(),
                length,
                conn.getHeaderField("Content-Type"),
                conn.getHeaderField("ETag"));
    }

    public HeadResult headObject(String bucket, String key) throws IOException {
        HttpURLConnection conn = signedRequest("HEAD", bucket, key, null, null);
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            throw errorFrom(conn, status);
        }
        Map<String, String> metadata = new HashMap<>();
        for (var entry : conn.getHeaderFields().entrySet()) {
            if (entry.getKey() == null || entry.getValue() == null || entry.getValue().isEmpty()) {
                continue;
            }
            String lowerKey = entry.getKey().toLowerCase(Locale.ROOT);
            if (lowerKey.startsWith("x-amz-meta-")) {
                metadata.put(lowerKey.substring("x-amz-meta-".length()), entry.getValue().get(0));
            }
        }
        Instant lastModified = null;
        String lastModifiedHeader = conn.getHeaderField("Last-Modified");
        if (lastModifiedHeader != null) {
            try {
                lastModified =
                        ZonedDateTime.parse(
                                        lastModifiedHeader, DateTimeFormatter.RFC_1123_DATE_TIME)
                                .toInstant();
            } catch (RuntimeException ignored) {
                lastModified = null;
            }
        }
        HeadResult result =
                new HeadResult(
                        parseLong(conn.getHeaderField("Content-Length"), -1),
                        conn.getHeaderField("Content-Type"),
                        conn.getHeaderField("ETag"),
                        lastModified,
                        metadata);
        conn.disconnect();
        return result;
    }

    /**
     * Creates a bucket (PUT bucket). No-op success when it already exists is the caller's check.
     */
    public void createBucket(String bucket) throws IOException {
        HttpURLConnection conn = signedRequest("PUT", bucket, null, null, null);
        conn.setDoOutput(true);
        conn.setFixedLengthStreamingMode(0);
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            // Read via errorFrom needs the error stream still open: getResponseCode consumed
            // headers only; errorFrom re-reads the error stream.
            throw errorFrom(conn, status);
        }
        conn.disconnect();
    }

    /** True when the bucket exists and is accessible; service errors surface as S3Exception. */
    public boolean headBucket(String bucket) throws IOException {
        HttpURLConnection conn = signedRequest("HEAD", bucket, null, null, null);
        int status = conn.getResponseCode();
        if (status == 404) {
            conn.disconnect();
            return false;
        }
        if (status < 200 || status >= 300) {
            throw errorFrom(conn, status);
        }
        conn.disconnect();
        return true;
    }

    public void deleteObject(String bucket, String key) throws IOException {
        HttpURLConnection conn = signedRequest("DELETE", bucket, key, null, null);
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            throw errorFrom(conn, status);
        }
        conn.disconnect();
    }

    /** Server-side copy within (or across) buckets via the {@code x-amz-copy-source} header. */
    public void copyObject(String sourceBucket, String sourceKey, String bucket, String key)
            throws IOException {
        Credentials creds = credentials();
        SigV4Signer signer = SigV4Signer.forS3(creds.toSignerCredentials(), region);
        URI uri = objectUri(bucket, key);
        String copySource = "/" + sourceBucket + "/" + sourceKey;
        List<SigV4Signer.Header> extra =
                List.of(
                        new SigV4Signer.Header("host", uri.getAuthority()),
                        new SigV4Signer.Header("x-amz-copy-source", copySource));
        var signed =
                signer.signHeader(
                        "PUT",
                        rawPath(bucket, key),
                        List.of(),
                        extra,
                        EMPTY_BODY_SHA256,
                        Instant.now(),
                        false);
        HttpURLConnection conn = openConnection(uri.toString(), "PUT");
        conn.setDoOutput(true);
        conn.setFixedLengthStreamingMode(0);
        conn.setRequestProperty("Authorization", signed.authorizationHeader());
        conn.setRequestProperty("x-amz-date", AMZ_DATE.format(Instant.now()));
        conn.setRequestProperty("x-amz-copy-source", copySource);
        if (creds.sessionToken() != null) {
            conn.setRequestProperty("x-amz-security-token", creds.sessionToken());
        }
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            throw errorFrom(conn, status);
        }
        conn.disconnect();
    }

    public ListResult listObjectsV2(
            String bucket, String prefix, String continuationToken, int maxKeys)
            throws IOException {
        List<SigV4Signer.QueryParam> query = new ArrayList<>();
        query.add(new SigV4Signer.QueryParam("list-type", "2"));
        if (prefix != null && !prefix.isEmpty()) {
            query.add(new SigV4Signer.QueryParam("prefix", prefix));
        }
        if (continuationToken != null) {
            query.add(new SigV4Signer.QueryParam("continuation-token", continuationToken));
        }
        if (maxKeys > 0) {
            query.add(new SigV4Signer.QueryParam("max-keys", Integer.toString(maxKeys)));
        }
        HttpURLConnection conn = signedRequest("GET", bucket, null, query, null);
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            throw errorFrom(conn, status);
        }
        byte[] body;
        try (InputStream in = conn.getInputStream()) {
            body = in.readAllBytes();
        }
        Document doc = parseXml(body);
        List<S3ObjectInfo> contents = new ArrayList<>();
        NodeList nodes = doc.getElementsByTagNameNS("*", "Contents");
        if (nodes.getLength() == 0 && doc.getElementsByTagName("Contents").getLength() > 0) {
            nodes = doc.getElementsByTagName("Contents");
        }
        for (int i = 0; i < nodes.getLength(); i++) {
            Element el = (Element) nodes.item(i);
            contents.add(
                    new S3ObjectInfo(
                            childText(el, "Key"),
                            childText(el, "ETag"),
                            parseLong(childText(el, "Size"), -1),
                            parseLastModified(childText(el, "LastModified"))));
        }
        boolean truncated =
                "true".equalsIgnoreCase(childText(doc.getDocumentElement(), "IsTruncated"));
        String next =
                truncated ? childText(doc.getDocumentElement(), "NextContinuationToken") : null;
        return new ListResult(contents, next, truncated);
    }

    /**
     * HEAD/DELETE/list helper: signs and opens a bodiless request. bucket==null means bucket root.
     */
    private HttpURLConnection signedRequest(
            String method,
            String bucket,
            String key,
            List<SigV4Signer.QueryParam> query,
            String ignored)
            throws IOException {
        Credentials creds = credentials();
        SigV4Signer signer = SigV4Signer.forS3(creds.toSignerCredentials(), region);
        URI uri = key == null ? bucketUri(bucket) : objectUri(bucket, key);
        String rawPath = key == null ? bucketRawPath(bucket) : rawPath(bucket, key);
        List<SigV4Signer.Header> signingHeaders =
                List.of(new SigV4Signer.Header("host", uri.getAuthority()));
        var signed =
                signer.signHeader(
                        method,
                        rawPath,
                        query == null ? List.of() : query,
                        signingHeaders,
                        EMPTY_BODY_SHA256,
                        Instant.now(),
                        false);
        String url = uri.toString();
        if (query != null && !query.isEmpty()) {
            url += "?" + SigV4Signer.canonicalQuery(query);
        }
        HttpURLConnection conn = openConnection(url, method);
        conn.setRequestProperty("Authorization", signed.authorizationHeader());
        conn.setRequestProperty("x-amz-date", AMZ_DATE.format(Instant.now()));
        if (creds.sessionToken() != null) {
            conn.setRequestProperty("x-amz-security-token", creds.sessionToken());
        }
        return conn;
    }

    // ---- Presign --------------------------------------------------------------

    public URI presignGetObject(
            String bucket, String key, Duration ttl, String responseContentDisposition)
            throws IOException {
        Credentials creds = credentials();
        SigV4Signer signer = SigV4Signer.forS3(creds.toSignerCredentials(), region);
        URI uri = objectUri(bucket, key);
        List<SigV4Signer.QueryParam> query = new ArrayList<>();
        if (responseContentDisposition != null) {
            query.add(
                    new SigV4Signer.QueryParam(
                            "response-content-disposition", responseContentDisposition));
        }
        long expiresSeconds = Math.max(1, ttl.toSeconds());
        var presigned =
                signer.presign(
                        "GET",
                        rawPath(bucket, key),
                        query,
                        List.of(new SigV4Signer.Header("host", uri.getAuthority())),
                        Instant.now(),
                        expiresSeconds,
                        true);
        String url = uri.getScheme() + "://" + uri.getAuthority() + presigned.url();
        try {
            return new URI(url);
        } catch (URISyntaxException e) {
            throw new IOException("Failed to build presigned URL", e);
        }
    }

    // ---- Addressing -------------------------------------------------------------

    private URI baseUri() {
        return endpoint != null ? endpoint : URI.create("https://s3." + region + ".amazonaws.com");
    }

    private String endpointPathPrefix() {
        String path = baseUri().getPath();
        if (path == null || path.isEmpty() || path.equals("/")) {
            return "";
        }
        return path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
    }

    private boolean usePathStyle() {
        // IP-literal endpoints cannot use virtual-hosted addressing (bucket.<ip> does not
        // resolve); the AWS SDK falls back to path-style here, and so do we.
        return pathStyle || (endpoint != null && isIpLiteral(endpoint.getHost()));
    }

    private static boolean isIpLiteral(String host) {
        if (host == null) {
            return false;
        }
        return host.contains(":") || host.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}");
    }

    private URI bucketUri(String bucket) {
        URI base = baseUri();
        if (usePathStyle()) {
            return buildUri(base.getAuthority(), endpointPathPrefix() + "/" + bucket);
        }
        return buildUri(bucket + "." + base.getAuthority(), "/");
    }

    private String bucketRawPath(String bucket) {
        return usePathStyle() ? "/" + bucket : "/";
    }

    private URI objectUri(String bucket, String key) {
        URI base = baseUri();
        if (usePathStyle()) {
            return buildUri(base.getAuthority(), endpointPathPrefix() + "/" + bucket + "/" + key);
        }
        return buildUri(bucket + "." + base.getAuthority(), "/" + key);
    }

    /**
     * Builds the wire URI by concatenation (the multi-arg URI constructor brackets {@code
     * host:port} authorities), percent-encoding each path segment once — the same encoding the
     * signer canonicalizes, so signed bytes and sent bytes agree.
     */
    private URI buildUri(String authority, String rawPath) {
        String[] segments = rawPath.split("/", -1);
        StringBuilder path = new StringBuilder();
        for (int i = 0; i < segments.length; i++) {
            if (i > 0) {
                path.append('/');
            }
            path.append(SigV4Signer.uriEncode(segments[i]));
        }
        return URI.create(baseUri().getScheme() + "://" + authority + path);
    }

    private String rawPath(String bucket, String key) {
        return usePathStyle() ? "/" + bucket + "/" + key : "/" + key;
    }

    // ---- Plumbing -----------------------------------------------------------------

    private Credentials credentials() {
        Credentials cached = cachedCredentials;
        Instant now = Instant.now();
        if (cached == null
                || (cached.expiresAt() != null
                        && !cached.expiresAt().isAfter(now.plusSeconds(60)))) {
            synchronized (this) {
                cached = cachedCredentials;
                if (cached == null
                        || (cached.expiresAt() != null
                                && !cached.expiresAt().isAfter(Instant.now().plusSeconds(60)))) {
                    cached = credentialsSupplier.get();
                    cachedCredentials = cached;
                }
            }
        }
        return cached;
    }

    private static HttpURLConnection openConnection(String url, String method) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setRequestMethod(method);
        conn.setInstanceFollowRedirects(false);
        return conn;
    }

    private static long parseLong(String value, long fallback) {
        if (value == null) {
            return fallback;
        }
        try {
            return Long.parseLong(value.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static Instant parseLastModified(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(value.trim());
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static S3Exception errorFrom(HttpURLConnection conn, int status) throws IOException {
        String code = "";
        String message = "S3 request failed with HTTP " + status;
        InputStream errorStream = conn.getErrorStream();
        if (errorStream != null) {
            byte[] body;
            try (InputStream in = errorStream) {
                body = in.readAllBytes();
            }
            if (looksXml(body)) {
                try {
                    Document doc = parseXml(body);
                    String parsedCode = firstText(doc, "Code");
                    if (parsedCode != null) {
                        code = parsedCode;
                    }
                    String parsedMessage = firstText(doc, "Message");
                    if (parsedMessage != null && !parsedMessage.isBlank()) {
                        message = parsedMessage;
                    }
                } catch (Exception ignored) {
                    // keep status-only message
                }
            }
        }
        conn.disconnect();
        return new S3Exception(status, code, message + " (HTTP " + status + ")");
    }

    private static boolean looksXml(byte[] body) {
        for (byte b : body) {
            if (b == ' ' || b == '\n' || b == '\r' || b == '\t') {
                continue;
            }
            return b == '<';
        }
        return false;
    }

    private static Document parseXml(byte[] body) throws IOException {
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setExpandEntityReferences(false);
            factory.setXIncludeAware(false);
            var builder = factory.newDocumentBuilder();
            builder.setErrorHandler(
                    new org.xml.sax.ErrorHandler() {
                        @Override
                        public void warning(org.xml.sax.SAXParseException e) {}

                        @Override
                        public void error(org.xml.sax.SAXParseException e)
                                throws org.xml.sax.SAXException {
                            throw e;
                        }

                        @Override
                        public void fatalError(org.xml.sax.SAXParseException e)
                                throws org.xml.sax.SAXException {
                            throw e;
                        }
                    });
            return builder.parse(new ByteArrayInputStream(body));
        } catch (Exception e) {
            throw new IOException("Failed to parse S3 XML response", e);
        }
    }

    private static String firstText(Document doc, String local) {
        NodeList nl = doc.getElementsByTagNameNS("*", local);
        if (nl.getLength() == 0) {
            nl = doc.getElementsByTagName(local);
        }
        return nl.getLength() == 0 ? null : nl.item(0).getTextContent();
    }

    private static String childText(Element parent, String local) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            org.w3c.dom.Node child = children.item(i);
            if (child.getNodeType() == org.w3c.dom.Node.ELEMENT_NODE
                    && local.equals(
                            child.getLocalName() != null
                                    ? child.getLocalName()
                                    : child.getNodeName())) {
                return child.getTextContent();
            }
        }
        return null;
    }

    @Override
    public void close() {
        // HttpURLConnection holds no pooled client state to release; kept for lifecycle parity
        // with the SDK client this replaces.
    }
}
