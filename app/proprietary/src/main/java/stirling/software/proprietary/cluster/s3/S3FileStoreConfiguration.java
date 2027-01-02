package stirling.software.proprietary.cluster.s3;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.FileStore;
import stirling.software.common.model.ApplicationProperties;

/** Activates the S3-backed transient {@link FileStore} when {@code cluster.artifactStore=s3}. */
@Slf4j
@Configuration
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "cluster", name = "artifactStore", havingValue = "s3")
public class S3FileStoreConfiguration {

    private final ApplicationProperties applicationProperties;

    @Bean(destroyMethod = "close")
    @ConditionalOnMissingBean
    public FileStore fileStore() {
        ApplicationProperties.Cluster.ArtifactS3 own = applicationProperties.getCluster().getS3();
        boolean separate = usesOwnBucket(own);
        ApplicationProperties.Storage.S3 cfg =
                separate ? own : applicationProperties.getStorage().getS3();
        String settings = separate ? "cluster.s3" : "storage.s3";
        String keyPrefix = own.getKeyPrefix();
        S3Clients.Bundle bundle = S3Clients.build(cfg, "cluster file store", settings);
        // FileStore has no signed-URL contract; close the unused presigner immediately.
        try {
            bundle.presigner().close();
        } catch (Exception ignored) {
        }
        log.info(
                "Cluster FileStore: s3 (bucket={}, keyPrefix={}, settings={})",
                cfg.getBucket(),
                keyPrefix,
                settings);
        return new S3FileStore(bundle.client(), cfg.getBucket(), keyPrefix, true);
    }

    /**
     * The blocks are never mixed. Half-filled {@code cluster.s3} settings fail the boot, because
     * falling back would send temporary files to the long-term bucket unnoticed.
     */
    private static boolean usesOwnBucket(ApplicationProperties.Storage.S3 own) {
        if (isSet(own.getBucket())) {
            return true;
        }
        if (isSet(own.getEndpoint()) || isSet(own.getAccessKey()) || isSet(own.getSecretKey())) {
            throw new IllegalStateException(
                    "cluster.s3.bucket is required when cluster.s3.endpoint, accessKey or"
                            + " secretKey is set. Leave them all blank to use storage.s3.");
        }
        return false;
    }

    private static boolean isSet(String value) {
        return value != null && !value.isBlank();
    }
}
