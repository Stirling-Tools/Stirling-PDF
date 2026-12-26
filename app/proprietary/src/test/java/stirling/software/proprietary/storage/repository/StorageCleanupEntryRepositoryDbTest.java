package stirling.software.proprietary.storage.repository;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import stirling.software.proprietary.storage.model.StorageCleanupEntry;

@DataJpaTest
@DirtiesContext
@ContextConfiguration(classes = StoredFileMigrationQueriesDbTest.TestApp.class)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class StorageCleanupEntryRepositoryDbTest {

    @Autowired private StorageCleanupEntryRepository repository;
    @Autowired private PlatformTransactionManager transactionManager;

    @AfterEach
    void wipe() {
        repository.deleteAllInBatch();
    }

    @Test
    void anEntrySavedSeparatelyOutlivesTheCallersRollback() {
        new TransactionTemplate(transactionManager)
                .executeWithoutResult(
                        tx -> {
                            repository.save(entry("joined"));
                            repository.saveSeparately(entry("separate"));
                            tx.setRollbackOnly();
                        });

        assertThat(repository.findAll())
                .extracting(StorageCleanupEntry::getStorageKey)
                .containsExactly("separate");
    }

    private static StorageCleanupEntry entry(String key) {
        StorageCleanupEntry entry = new StorageCleanupEntry();
        entry.setStorageKey(key);
        return entry;
    }
}
