package stirling.software.proprietary.policy.ledger;

import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;

import jakarta.inject.Inject;

import stirling.software.proprietary.testsupport.jpa.JpaTest;

/**
 * {@link JpaProcessedLedger} against the shared contract on a real (H2) database. The inherited
 * tests run outside {@code @JpaTest}'s per-test transaction (the transaction attribute resolves
 * against the declaring class, the plain contract base), so every ledger call commits in its own
 * transaction as at runtime; state is wiped explicitly instead of relying on rollback.
 */
@JpaTest
class JpaProcessedLedgerDbTest extends ProcessedLedgerContractTest {

    @Inject private ProcessedFileRepository repository;

    @AfterEach
    void wipeLedger() {
        // deleteAll() skips entities whose isNew() is hardcoded true, so use the bulk form.
        repository.deleteAllInBatch();
    }

    @Override
    ProcessedLedger newLedger(Supplier<Long> nowMillis) {
        return new JpaProcessedLedger(repository, nowMillis);
    }
}
