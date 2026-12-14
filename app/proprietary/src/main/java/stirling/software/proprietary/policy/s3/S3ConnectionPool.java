package stirling.software.proprietary.policy.s3;

import java.net.URI;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import jakarta.annotation.PreDestroy;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.cluster.s3.MiniS3Client;
import stirling.software.proprietary.cluster.s3.S3Clients;

/**
 * Long-lived {@link MiniS3Client}s for policy S3 sources and sinks, one per distinct {@link
 * S3Config}, closed at shutdown. An edited spec simply maps to a new entry, and a stale entry costs
 * nothing (the hand-rolled client holds no pooled sockets or threads). Clients sign exclusively
 * with the spec's own credentials - there is deliberately no fallback to the server's AWS
 * credential chain, so user-supplied config can never borrow the host's identity. Endpoints are
 * guarded against private addresses before a client is ever built, since they come from portal
 * users rather than the operator.
 */
@Service
public class S3ConnectionPool {

    private final ApplicationProperties applicationProperties;
    private final Function<S3Config, MiniS3Client> clientFactory;
    private final Map<S3Config, MiniS3Client> clients = new ConcurrentHashMap<>();

    @Autowired
    public S3ConnectionPool(ApplicationProperties applicationProperties) {
        this(applicationProperties, S3ConnectionPool::buildClient);
    }

    /** Factory-injecting constructor for tests. */
    public S3ConnectionPool(
            ApplicationProperties applicationProperties,
            Function<S3Config, MiniS3Client> clientFactory) {
        this.applicationProperties = applicationProperties;
        this.clientFactory = clientFactory;
    }

    public MiniS3Client clientFor(S3Config config) {
        requirePermittedEndpoint(config);
        return clients.computeIfAbsent(config, clientFactory);
    }

    /**
     * A user-supplied endpoint must not reach loopback, link-local, or private addresses unless the
     * operator has opted in via {@code policies.allowPrivateS3Endpoints}.
     */
    private void requirePermittedEndpoint(S3Config config) {
        if (config.endpoint() == null) {
            return;
        }
        try {
            S3Clients.validateEndpointHost(
                    URI.create(config.endpoint()),
                    applicationProperties.getPolicies().isAllowPrivateS3Endpoints(),
                    "S3 source endpoint",
                    "set policies.allowPrivateS3Endpoints=true to opt in (e.g. for a local"
                            + " MinIO).");
        } catch (IllegalStateException e) {
            throw new IllegalArgumentException(e.getMessage(), e);
        }
    }

    private static MiniS3Client buildClient(S3Config config) {
        MiniS3Client.Credentials credentials =
                new MiniS3Client.Credentials(config.accessKeyId(), config.secretAccessKey(), null);
        // Path-style addressing whenever a custom endpoint is set: S3-compatible
        // stores rarely support virtual-hosted bucket DNS.
        return new MiniS3Client(
                config.endpoint() == null ? null : URI.create(config.endpoint()),
                config.region(),
                () -> credentials,
                config.endpoint() != null,
                true);
    }

    @PreDestroy
    void closeClients() {
        clients.values().forEach(MiniS3Client::close);
        clients.clear();
    }
}
