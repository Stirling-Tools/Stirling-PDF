package stirling.software.proprietary.policy.input;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.cluster.s3.MiniS3Client;
import stirling.software.proprietary.cluster.s3.S3Exception;
import stirling.software.proprietary.policy.model.InputSpec;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.s3.S3Config;
import stirling.software.proprietary.policy.s3.S3ConnectionPool;
import stirling.software.proprietary.policy.s3.S3ConnectionResolver;
import stirling.software.proprietary.policy.s3.S3Identities;
import stirling.software.proprietary.policy.source.Source;

/**
 * Reads input files from an Amazon S3 (or S3-compatible) bucket; each listed object is its own unit
 * of work, claimed through the {@link ResolveContext} ledger and tracked in place. Identity and
 * version gate come from {@link S3Identities}, so the steady-state sweep never downloads content.
 * Options: "connectionId" references the stored S3 connection (an {@code IntegrationConfig} owning
 * bucket, region, endpoint, and credentials - resolved by {@link S3ConnectionResolver}); "prefix"
 * (only keys starting with it are read) and "mode" are per-source, where mode is "consume"
 * (default: a processed object is deleted once every policy that claimed it has settled
 * successfully and it is still the version that ran; failures stay in place and are not retried
 * until they change) or "snapshot" (stateless, every run sees the full set). Keys ending in "/"
 * (folder placeholders) and keys with a dot-prefixed path segment are never picked up, mirroring
 * the folder source's hidden-file rule.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class S3InputSource implements InputSource {

    private static final String TYPE = "s3";

    private final S3ConnectionPool connectionPool;
    private final S3ConnectionResolver connectionResolver;

    @Override
    public String type() {
        return TYPE;
    }

    @Override
    public boolean supports(InputSpec spec) {
        return spec != null && TYPE.equals(spec.type());
    }

    /**
     * Fails fast at save time: an unknown/disabled/unusable connection, bad config shape, a private
     * endpoint without the operator opt-in, or a bucket the connection cannot list.
     */
    @Override
    public void validate(InputSpec spec) {
        S3Config config = connectionResolver.resolve(spec.options());
        try {
            connectionPool
                    .clientFor(config)
                    .listObjectsV2(config.bucket(), config.prefix(), null, 0);
        } catch (S3Exception | IOException e) {
            throw new IllegalArgumentException(
                    "cannot access s3://"
                            + config.bucket()
                            + "/"
                            + config.prefix()
                            + ": "
                            + e.getMessage(),
                    e);
        }
    }

    /** Remote object access uses the source's configured S3 connection, shared by its policies. */
    @Override
    public List<ResolvedInput> resolve(Source source, ResolveContext ctx, String policyOwner)
            throws IOException {
        return resolve(source.toInputSpec(), ctx);
    }

    @Override
    public List<ResolvedInput> resolve(InputSpec spec, ResolveContext ctx) throws IOException {
        S3Config config = connectionResolver.resolve(spec.options());
        MiniS3Client client = connectionPool.clientFor(config);
        // A listing failure propagates so the sweep reads it as "could not list" (which vetoes
        // presence cleanup), never as "verifiably no objects".
        List<MiniS3Client.S3ObjectInfo> objects = listObjects(client, config);

        if (config.snapshot()) {
            return objects.stream()
                    .map(
                            object ->
                                    ResolvedInput.of(
                                            PolicyInputs.of(
                                                    List.of(
                                                            objectResource(
                                                                    client, config, object)))))
                    .toList();
        }

        ctx.reportPresent(
                objects.stream()
                        .map(object -> S3Identities.identity(config.bucket(), object.key()))
                        .toList());

        boolean track = "track".equals(String.valueOf(spec.options().get("mode")).trim());
        List<ResolvedInput> work = new ArrayList<>();
        for (MiniS3Client.S3ObjectInfo object : objects) {
            String identity = S3Identities.identity(config.bucket(), object.key());
            String gate = S3Identities.gate(object.eTag(), object.size(), object.lastModified());
            if (!ctx.claim(identity, gate, null)) {
                continue;
            }
            work.add(
                    ResolvedInput.forFile(
                            PolicyInputs.of(List.of(objectResource(client, config, object))),
                            identity,
                            success ->
                                    complete(
                                            ctx,
                                            client,
                                            config,
                                            object.key(),
                                            identity,
                                            gate,
                                            success,
                                            track)));
        }
        return work;
    }

    /**
     * Settle at the version this run claimed, then remove the object only when it still carries
     * that version and every policy that claimed it has settled DONE, mirroring the folder source's
     * consensus delete. A failed run settles ERROR and never deletes; the DONE row of an object
     * that could not be deleted still stops reprocessing.
     */
    private void complete(
            ResolveContext ctx,
            MiniS3Client client,
            S3Config config,
            String key,
            String identity,
            String claimGate,
            boolean success,
            boolean track) {
        ctx.settle(identity, claimGate, null, success);
        if (!success || track) {
            return;
        }
        try {
            MiniS3Client.HeadResult head = client.headObject(config.bucket(), key);
            String currentGate =
                    S3Identities.gate(head.eTag(), head.contentLength(), head.lastModified());
            if (currentGate.equals(claimGate) && ctx.allSettledDone(identity)) {
                client.deleteObject(config.bucket(), key);
            }
        } catch (S3Exception e) {
            if (e.isNotFound()) {
                // Removed by the user or a co-watching policy's own consensus delete: nothing to
                // do.
                return;
            }
            log.warn("Could not remove consumed S3 object {}: {}", identity, e.getMessage());
        } catch (IOException e) {
            log.warn("Could not remove consumed S3 object {}: {}", identity, e.getMessage());
        }
    }

    /** Every ingestible object under the configured prefix, across all listing pages. */
    private static List<MiniS3Client.S3ObjectInfo> listObjects(MiniS3Client client, S3Config config)
            throws IOException {
        List<MiniS3Client.S3ObjectInfo> objects = new ArrayList<>();
        String continuationToken = null;
        do {
            MiniS3Client.ListResult page =
                    client.listObjectsV2(
                            config.bucket(),
                            config.prefix().isEmpty() ? null : config.prefix(),
                            continuationToken,
                            0);
            for (MiniS3Client.S3ObjectInfo object : page.contents()) {
                if (ingestible(object)) {
                    objects.add(object);
                }
            }
            continuationToken = page.nextContinuationToken();
        } while (continuationToken != null);
        return objects;
    }

    /**
     * Folder-placeholder keys (ending "/") and keys with a dot-prefixed segment are skipped, so a
     * hidden convention (e.g. a future output sink's staging prefix) is never re-ingested.
     */
    private static boolean ingestible(MiniS3Client.S3ObjectInfo object) {
        String key = object.key();
        if (key.isEmpty() || key.endsWith("/")) {
            return false;
        }
        for (String segment : key.split("/")) {
            if (segment.startsWith(".")) {
                return false;
            }
        }
        return true;
    }

    private static Resource objectResource(
            MiniS3Client client, S3Config config, MiniS3Client.S3ObjectInfo object) {
        return new S3ObjectResource(client, config.bucket(), object);
    }

    /**
     * Streams the object on demand, pinned to the ETag observed at listing time so a run never
     * reads a different version than the sweep claimed (a swapped object fails the read with a
     * precondition error and the new version is claimed by a later sweep).
     */
    private static final class S3ObjectResource extends AbstractResource {

        private final MiniS3Client client;
        private final String bucket;
        private final String key;
        private final String eTag;
        private final Long size;

        private S3ObjectResource(
                MiniS3Client client, String bucket, MiniS3Client.S3ObjectInfo object) {
            this.client = client;
            this.bucket = bucket;
            this.key = object.key();
            this.eTag = object.eTag();
            this.size = object.size();
        }

        @Override
        public InputStream getInputStream() throws IOException {
            try {
                return client.getObject(bucket, key, eTag).body();
            } catch (S3Exception e) {
                if (e.isNotFound()) {
                    throw new FileNotFoundException(getDescription() + " no longer exists");
                }
                throw new IOException(
                        "Could not read " + getDescription() + ": " + e.getMessage(), e);
            }
        }

        /** Listed just now; readers get a precise error from {@link #getInputStream} instead. */
        @Override
        public boolean exists() {
            return true;
        }

        @Override
        public long contentLength() {
            return size == null ? -1 : size;
        }

        @Override
        public String getFilename() {
            return key.substring(key.lastIndexOf('/') + 1);
        }

        @Override
        public String getDescription() {
            return "S3 object " + S3Identities.identity(bucket, key);
        }
    }
}
