package stirling.software.common.cluster.inprocess;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.FileStore;

/**
 * Always-on wiring for the per-node local-disk {@link FileStore}. Active when {@code
 * cluster.artifactStore=local} (the default; {@code matchIfMissing=true}). The S3 artifact-store
 * supplies its own bean when {@code cluster.artifactStore=s3}.
 */
@Slf4j
@Configuration
@ConditionalOnProperty(
        prefix = "cluster",
        name = "artifactStore",
        havingValue = "local",
        matchIfMissing = true)
public class LocalDiskFileStoreConfiguration {

    private static final Path DEFAULT_DIR = Path.of("/tmp/stirling-files");

    @Bean
    @ConditionalOnMissingBean
    public FileStore fileStore(@Value("${stirling.tempDir:}") String tempDir) {
        boolean defaultLocation = tempDir.isBlank() || Path.of(tempDir).equals(DEFAULT_DIR);
        LocalDiskFileStore store =
                new LocalDiskFileStore(
                        tempDir.isBlank() ? defaultDir().toString() : tempDir, defaultLocation);
        try {
            store.createBaseDirectory();
        } catch (IOException e) {
            // Storing a file tries again and reports it; most tools never store one.
            log.warn("File store directory is not usable: {}", e.getMessage());
        }
        return store;
    }

    private static Path defaultDir() {
        return File.separatorChar == '\\'
                ? Path.of(System.getProperty("java.io.tmpdir"), "stirling-files")
                : DEFAULT_DIR;
    }
}
