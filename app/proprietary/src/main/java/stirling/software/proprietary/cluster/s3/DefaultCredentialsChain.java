package stirling.software.proprietary.cluster.s3;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Supplier;

/**
 * Minimal AWS default credential chain for {@link S3Clients}: environment variables, then shared
 * config/credentials files, then container/instance metadata (ECS relative/full URI, EC2 IMDSv2).
 * Only used when {@code storage.s3} carries no explicit access/secret keys (the SDK's {@code
 * DefaultCredentialsProvider} behaviour it replaces). Resolved lazily on first use by {@link
 * MiniS3Client} and cached until any expiry approaches.
 */
final class DefaultCredentialsChain implements Supplier<MiniS3Client.Credentials> {

    private static final int METADATA_TIMEOUT_MS = 2_000;

    @Override
    public MiniS3Client.Credentials get() {
        MiniS3Client.Credentials fromEnv = fromEnvironment();
        if (fromEnv != null) {
            return fromEnv;
        }
        MiniS3Client.Credentials fromFiles = fromSharedFiles();
        if (fromFiles != null) {
            return fromFiles;
        }
        MiniS3Client.Credentials fromContainer = fromContainerCredentials();
        if (fromContainer != null) {
            return fromContainer;
        }
        MiniS3Client.Credentials fromInstance = fromInstanceMetadata();
        if (fromInstance != null) {
            return fromInstance;
        }
        throw new IllegalStateException(
                "No AWS credentials found in the default chain (environment, shared config/"
                        + "credentials files, container or instance metadata). Set "
                        + "storage.s3.access-key/secret-key or provide credentials to the process.");
    }

    private static MiniS3Client.Credentials fromEnvironment() {
        String access =
                firstNonBlank(System.getenv("AWS_ACCESS_KEY_ID"), System.getenv("AWS_ACCESS_KEY"));
        String secret =
                firstNonBlank(
                        System.getenv("AWS_SECRET_ACCESS_KEY"), System.getenv("AWS_SECRET_KEY"));
        if (access == null || secret == null) {
            return null;
        }
        return new MiniS3Client.Credentials(access, secret, System.getenv("AWS_SESSION_TOKEN"));
    }

    private static MiniS3Client.Credentials fromSharedFiles() {
        String profile =
                firstNonBlank(System.getenv("AWS_PROFILE"), System.getenv("AWS_DEFAULT_PROFILE"));
        if (profile == null) {
            profile = "default";
        }
        Path credentialsFile = envPath("AWS_SHARED_CREDENTIALS_FILE", ".aws/credentials");
        MiniS3Client.Credentials fromCredentials = fromIniFile(credentialsFile, profile, false);
        if (fromCredentials != null) {
            return fromCredentials;
        }
        Path configFile = envPath("AWS_CONFIG_FILE", ".aws/config");
        return fromIniFile(configFile, profile, true);
    }

    private static Path envPath(String envVar, String homeRelative) {
        String override = System.getenv(envVar);
        if (override != null && !override.isBlank()) {
            return Path.of(override);
        }
        return Path.of(System.getProperty("user.home"), homeRelative);
    }

    private static MiniS3Client.Credentials fromIniFile(
            Path file, String profile, boolean configFile) {
        Map<String, String> values;
        try {
            values = readIni(file, configFile ? "profile " + profile : profile);
            if (values == null && !configFile) {
                values = readIni(file, "profile " + profile);
            }
        } catch (IOException e) {
            return null;
        }
        if (values == null) {
            return null;
        }
        String access = values.get("aws_access_key_id");
        String secret = values.get("aws_secret_access_key");
        if (access == null || secret == null) {
            return null;
        }
        String token = values.get("aws_session_token");
        if (token == null) {
            token = values.get("aws_security_token");
        }
        return new MiniS3Client.Credentials(access, secret, token);
    }

    /** Reads one INI section into a key→value map; null when the section is absent. */
    private static Map<String, String> readIni(Path file, String section) throws IOException {
        if (!Files.isRegularFile(file)) {
            return null;
        }
        Map<String, String> current = null;
        Map<String, String> result = null;
        for (String rawLine : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            String line = rawLine.trim();
            if (line.isEmpty() || line.startsWith("#") || line.startsWith(";")) {
                continue;
            }
            if (line.startsWith("[") && line.endsWith("]")) {
                String name = line.substring(1, line.length() - 1).trim();
                current = new LinkedHashMap<>();
                if (name.equals(section)) {
                    result = current;
                }
                continue;
            }
            int eq = line.indexOf('=');
            if (current != null && eq > 0) {
                current.put(line.substring(0, eq).trim(), line.substring(eq + 1).trim());
            }
        }
        return result;
    }

    private static MiniS3Client.Credentials fromContainerCredentials() {
        String uriString = null;
        String relative = System.getenv("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI");
        String full = System.getenv("AWS_CONTAINER_CREDENTIALS_FULL_URI");
        if (relative != null && !relative.isBlank()) {
            uriString = "http://169.254.170.2" + relative;
        } else if (full != null && !full.isBlank()) {
            uriString = full;
        }
        if (uriString == null) {
            return null;
        }
        try {
            String authToken = System.getenv("AWS_CONTAINER_AUTHORIZATION_TOKEN");
            String body = httpGet(uriString, authToken, null);
            return parseMetadataJson(body);
        } catch (Exception e) {
            return null;
        }
    }

    private static MiniS3Client.Credentials fromInstanceMetadata() {
        try {
            String token = httpPutToken("http://169.254.169.254/latest/api/token");
            String role =
                    httpGet(
                            "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
                            null,
                            token);
            if (role == null || role.isBlank()) {
                return null;
            }
            String body =
                    httpGet(
                            "http://169.254.169.254/latest/meta-data/iam/security-credentials/"
                                    + role.trim(),
                            null,
                            token);
            return parseMetadataJson(body);
        } catch (Exception e) {
            return null;
        }
    }

    private static MiniS3Client.Credentials parseMetadataJson(String body) {
        if (body == null) {
            return null;
        }
        String access = jsonString(body, "AccessKeyId");
        String secret = jsonString(body, "SecretAccessKey");
        if (access == null || secret == null) {
            return null;
        }
        String token = jsonString(body, "Token");
        Instant expiresAt = null;
        String expiration = jsonString(body, "Expiration");
        if (expiration != null) {
            try {
                expiresAt = Instant.parse(expiration);
            } catch (RuntimeException ignored) {
                expiresAt = null;
            }
        }
        return new MiniS3Client.Credentials(access, secret, token, expiresAt);
    }

    /** Pulls one string field out of a flat metadata JSON object (no nested values needed). */
    private static String jsonString(String json, String field) {
        String needle = "\"" + field + "\"";
        int keyAt = json.indexOf(needle);
        if (keyAt < 0) {
            return null;
        }
        int colon = json.indexOf(':', keyAt + needle.length());
        if (colon < 0) {
            return null;
        }
        int quoteStart = json.indexOf('"', colon);
        if (quoteStart < 0) {
            return null;
        }
        StringBuilder out = new StringBuilder();
        for (int i = quoteStart + 1; i < json.length(); i++) {
            char c = json.charAt(i);
            if (c == '\\' && i + 1 < json.length()) {
                out.append(json.charAt(++i));
            } else if (c == '"') {
                return out.toString();
            } else {
                out.append(c);
            }
        }
        return null;
    }

    private static String httpGet(String url, String authToken, String imdsToken)
            throws IOException {
        HttpURLConnection conn = (HttpURLConnection) URI.create(url).toURL().openConnection();
        conn.setConnectTimeout(METADATA_TIMEOUT_MS);
        conn.setReadTimeout(METADATA_TIMEOUT_MS);
        if (authToken != null && !authToken.isBlank()) {
            conn.setRequestProperty("Authorization", authToken);
        }
        if (imdsToken != null) {
            conn.setRequestProperty("X-aws-ec2-metadata-token", imdsToken);
        }
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            conn.disconnect();
            return null;
        }
        try (var in = conn.getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static String httpPutToken(String url) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) URI.create(url).toURL().openConnection();
        conn.setConnectTimeout(METADATA_TIMEOUT_MS);
        conn.setReadTimeout(METADATA_TIMEOUT_MS);
        conn.setRequestMethod("PUT");
        conn.setRequestProperty("X-aws-ec2-metadata-token-ttl-seconds", "21600");
        conn.setDoOutput(true);
        conn.getOutputStream().close();
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) {
            conn.disconnect();
            return null;
        }
        try (var in = conn.getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static String firstNonBlank(String first, String second) {
        if (first != null && !first.isBlank()) {
            return first;
        }
        return second != null && !second.isBlank() ? second : null;
    }
}
