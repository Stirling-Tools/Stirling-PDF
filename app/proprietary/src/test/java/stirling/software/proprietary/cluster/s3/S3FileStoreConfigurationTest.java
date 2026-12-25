package stirling.software.proprietary.cluster.s3;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.model.ApplicationProperties;

/** Temporary job files can live apart from long-term storage, and existing setups do not move. */
class S3FileStoreConfigurationTest {

    @Test
    void noClusterBucket_keepsUsingTheStorageBucket() {
        ApplicationProperties properties = properties();
        properties.getStorage().getS3().setBucket("long-term");

        assertStore(properties, "long-term", "transient/abc");
    }

    @Test
    void keyPrefixAlone_doesNotSwitchBuckets() {
        ApplicationProperties properties = properties();
        properties.getStorage().getS3().setBucket("long-term");
        properties.getCluster().getS3().setKeyPrefix("jobs");

        assertStore(properties, "long-term", "jobs/abc");
    }

    @Test
    void clusterBucket_isUsedWithoutAnyStorageSettings() {
        ApplicationProperties properties = properties();
        properties.getStorage().setEnabled(false);
        properties.getCluster().getS3().setBucket("temporary");

        assertStore(properties, "temporary", "transient/abc");
    }

    @Test
    void halfFilledClusterSettings_failInsteadOfUsingTheStorageBucket() {
        ApplicationProperties properties = properties();
        properties.getStorage().getS3().setBucket("long-term");
        properties.getCluster().getS3().setEndpoint("https://s3.example.com");

        assertThatThrownBy(() -> new S3FileStoreConfiguration(properties).fileStore())
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("cluster.s3.bucket");
    }

    @Test
    void settingsFileKeys_bind() {
        ApplicationProperties.Cluster cluster =
                new Binder(
                                new MapConfigurationPropertySource(
                                        Map.of(
                                                "cluster.s3.bucket", "temporary",
                                                "cluster.s3.keyPrefix", "jobs/",
                                                "cluster.s3.pathStyleAccess", "true")))
                        .bind("cluster", Bindable.of(ApplicationProperties.Cluster.class))
                        .get();

        assertThat(cluster.getS3().getBucket()).isEqualTo("temporary");
        assertThat(cluster.getS3().getKeyPrefix()).isEqualTo("jobs/");
        assertThat(cluster.getS3().isPathStyleAccess()).isTrue();
    }

    private static ApplicationProperties properties() {
        return new ApplicationProperties();
    }

    private static void assertStore(ApplicationProperties properties, String bucket, String key) {
        try (S3FileStore store =
                (S3FileStore) new S3FileStoreConfiguration(properties).fileStore()) {
            assertThat(ReflectionTestUtils.getField(store, "bucket")).isEqualTo(bucket);
            assertThat(store.resolveKey("abc")).isEqualTo(key);
        }
    }
}
