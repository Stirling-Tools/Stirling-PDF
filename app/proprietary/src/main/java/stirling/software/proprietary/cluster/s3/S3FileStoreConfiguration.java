package stirling.software.proprietary.cluster.s3;

import org.eclipse.microprofile.config.inject.ConfigProperty;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.FileStore;
import stirling.software.common.model.ApplicationProperties;

/** Activates the S3-backed transient {@link FileStore} when {@code cluster.artifactStore=s3}. */
@Slf4j
@ApplicationScoped
@RequiredArgsConstructor
public class S3FileStoreConfiguration {

    private final ApplicationProperties applicationProperties;

    @Produces
    @Singleton
    @jakarta.enterprise.inject.Alternative
    @jakarta.annotation.Priority(1)
    public FileStore fileStore(
            @ConfigProperty(name = "cluster.artifactStore", defaultValue = "local")
                    String artifactStore,
            @ConfigProperty(name = "cluster.s3.keyPrefix", defaultValue = "transient/")
                    String keyPrefix,
            @ConfigProperty(name = "stirling.tempDir", defaultValue = "/tmp/stirling-files")
                    String tempDir) {
        // Runtime choice: CDI producers cannot be switched off by config like Spring's conditions.
        if (!"s3".equals(artifactStore)) {
            return new stirling.software.common.cluster.inprocess.LocalDiskFileStore(tempDir);
        }
        ApplicationProperties.Storage.S3 cfg = applicationProperties.getStorage().getS3();
        S3Clients.Bundle bundle = S3Clients.build(cfg, "cluster file store");
        // FileStore has no signed-URL contract; close the unused presigner immediately.
        try {
            bundle.presigner().close();
        } catch (Exception ignored) {
        }
        log.info("Cluster FileStore: s3 (bucket={}, keyPrefix={})", cfg.getBucket(), keyPrefix);
        return new S3FileStore(bundle.client(), cfg.getBucket(), keyPrefix, true);
    }
}
