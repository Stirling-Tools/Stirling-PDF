package stirling.software.proprietary.cluster.s3;

import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.function.Supplier;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;

/**
 * Shared factory for {@link MiniS3Client} instances used by both {@code S3StorageProvider} and
 * {@code S3FileStore}, so endpoint/region/credentials wiring lives in exactly one place. (This is
 * the hand-rolled replacement for the AWS SDK factory pair this class used to assemble.)
 */
@Slf4j
public final class S3Clients {

    private S3Clients() {}

    /** A built client with its lifecycle. Presigning is a method on the client, not a peer. */
    public record Bundle(MiniS3Client client) implements AutoCloseable {
        @Override
        public void close() {
            try {
                client.close();
            } catch (Exception e) {
                log.warn("Error closing S3 client", e);
            }
        }
    }

    /** Build a client from the shared S3 config block. */
    public static Bundle build(ApplicationProperties.Storage.S3 cfg, String usage) {
        if (cfg == null) {
            throw new IllegalStateException(
                    usage + " requires storage.s3.* configuration to be set");
        }
        if (cfg.getBucket() == null || cfg.getBucket().isBlank()) {
            throw new IllegalStateException(usage + " requires storage.s3.bucket to be set");
        }
        String region =
                cfg.getRegion() == null || cfg.getRegion().isBlank()
                        ? "us-east-1"
                        : cfg.getRegion();

        URI endpoint = null;
        if (cfg.getEndpoint() != null && !cfg.getEndpoint().isBlank()) {
            try {
                endpoint = new URI(cfg.getEndpoint());
            } catch (URISyntaxException e) {
                throw new IllegalStateException(
                        "Invalid storage.s3.endpoint: " + cfg.getEndpoint(), e);
            }
            validateEndpointHost(endpoint, cfg.isAllowPrivateEndpoints());
        }

        boolean hasStaticCreds =
                cfg.getAccessKey() != null
                        && !cfg.getAccessKey().isBlank()
                        && cfg.getSecretKey() != null
                        && !cfg.getSecretKey().isBlank();
        Supplier<MiniS3Client.Credentials> credentials;
        if (hasStaticCreds) {
            MiniS3Client.Credentials staticCreds =
                    new MiniS3Client.Credentials(cfg.getAccessKey(), cfg.getSecretKey(), null);
            credentials = () -> staticCreds;
        } else {
            credentials = new DefaultCredentialsChain();
        }

        log.debug(
                "Configured S3 {}: bucket={}, region={}, endpoint={}, pathStyle={}",
                usage,
                cfg.getBucket(),
                region,
                cfg.getEndpoint() == null || cfg.getEndpoint().isBlank()
                        ? "<aws-default>"
                        : cfg.getEndpoint(),
                cfg.isPathStyleAccess());

        return new Bundle(
                new MiniS3Client(
                        endpoint,
                        region,
                        credentials,
                        cfg.isPathStyleAccess(),
                        shouldSendRequestChecksum(cfg.getRequestChecksumCalculation())));
    }

    /**
     * Block SSRF via the S3 endpoint setting. An admin who can edit config could otherwise point
     * the client at the cloud metadata service (e.g. {@code http://169.254.169.254/}) and
     * exfiltrate instance-role credentials. Reject any endpoint whose host resolves to a loopback,
     * link-local, or RFC1918 private address unless the operator has explicitly opted in via {@code
     * storage.s3.allow-private-endpoints=true}.
     */
    static void validateEndpointHost(URI endpoint, boolean allowPrivate) {
        validateEndpointHost(
                endpoint,
                allowPrivate,
                "storage.s3.endpoint",
                "set storage.s3.allow-private-endpoints=true to opt in"
                        + " (e.g. for MinIO or in-cluster S3).");
    }

    /**
     * The same private-address guard for S3 endpoints configured outside the {@code storage.s3.*}
     * block (e.g. per-source policy config), with the setting named in messages supplied by the
     * caller.
     */
    public static void validateEndpointHost(
            URI endpoint, boolean allowPrivate, String settingName, String optInHint) {
        if (allowPrivate) {
            return;
        }
        String host = endpoint.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalStateException(settingName + " must include a host: " + endpoint);
        }
        InetAddress[] addresses;
        try {
            addresses = InetAddress.getAllByName(host);
        } catch (UnknownHostException e) {
            throw new IllegalStateException(
                    "Unable to resolve " + settingName + " host '" + host + "'", e);
        }
        for (InetAddress address : addresses) {
            if (isPrivateOrLocal(address)) {
                throw new IllegalStateException(
                        settingName
                                + " host '"
                                + host
                                + "' resolves to private/link-local address "
                                + address.getHostAddress()
                                + "; "
                                + optInHint);
            }
        }
    }

    private static boolean isPrivateOrLocal(InetAddress address) {
        return address.isLoopbackAddress()
                || address.isLinkLocalAddress()
                || address.isSiteLocalAddress()
                || address.isAnyLocalAddress()
                || address.isMulticastAddress();
    }

    /**
     * Maps the {@code storage.s3.request-checksum-calculation} setting onto whether PUTs carry a
     * CRC32 checksum header: WHEN_SUPPORTED (default) and unknown values send one, WHEN_REQUIRED
     * does not. (Response checksum validation has no equivalent in the hand-rolled client; GET
     * bodies are no longer checksum-verified.)
     */
    static boolean shouldSendRequestChecksum(String value) {
        if (value == null || value.isBlank()) {
            return true;
        }
        String normalized = value.trim().toUpperCase(java.util.Locale.ROOT);
        return switch (normalized) {
            case "WHEN_SUPPORTED" -> true;
            case "WHEN_REQUIRED" -> false;
            default -> {
                log.warn(
                        "Unknown storage.s3.request-checksum-calculation value '{}',"
                                + " falling back to WHEN_SUPPORTED",
                        value);
                yield true;
            }
        };
    }
}
