package stirling.software.proprietary.policy.ledger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.AutoConfigurationPackage;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * {@link JpaProcessedLedger} against the shared contract on a real (H2) database. The inherited
 * tests run outside {@code @DataJpaTest}'s per-test transaction (the transaction attribute resolves
 * against the declaring class, the plain contract base), so every ledger call commits in its own
 * transaction as at runtime; state is wiped explicitly instead of relying on rollback.
 */
@DataJpaTest
class JpaProcessedLedgerDbTest extends ProcessedLedgerContractTest {

    @Autowired private ProcessedFileRepository repository;

    @AfterEach
    void wipeLedger() {
        // deleteAll() skips entities whose isNew() is hardcoded true, so use the bulk form.
        repository.deleteAllInBatch();
    }

    @Override
    ProcessedLedger newLedger(Supplier<Long> nowMillis) {
        return new JpaProcessedLedger(repository, false, nowMillis);
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inAClusterOnlyClaimsOfDeadNodesAreRecovered() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger live = new JpaProcessedLedger(repository, true, clock::get);
        JpaProcessedLedger dead = new JpaProcessedLedger(repository, true, clock::get);
        assertTrue(live.claim("p", "failed.pdf", "g", null));
        live.settle("p", "failed.pdf", "g", null, false);
        assertTrue(live.reclaimFailed("p", "failed.pdf", "g"));
        assertTrue(live.claim("p", "long.pdf", "g", null));
        assertTrue(dead.claim("p", "orphan.pdf", "g", null));

        new JpaProcessedLedger(repository, true, clock::get).recoverInterrupted();
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("orphan.pdf"));

        for (long ran = 0; ran <= JpaProcessedLedger.ABANDONED_AFTER_MS; ran += 60_000) {
            clock.addAndGet(60_000);
            live.renewClaims();
        }
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("long.pdf"));
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("failed.pdf"));
        assertEquals(ProcessedFileStatus.INTERRUPTED, statusOf("orphan.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void timeSpentHashingDoesNotAgeAClaim() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger node = new JpaProcessedLedger(repository, true, clock::get);
        for (String version : List.of("v1", "v2")) {
            assertTrue(node.claim("p", "big.pdf", version, () -> slowHash(clock, version)));
            node.recoverInterrupted();
            assertEquals(ProcessedFileStatus.PROCESSING, statusOf("big.pdf"));
            node.settle("p", "big.pdf", version, version, true);
        }
    }

    @Test
    void afterAnOutageOtherNodesRenewBeforeAnythingIsRecovered() {
        ProcessedFileRepository flaky = mock(ProcessedFileRepository.class);
        JpaProcessedLedger node = new JpaProcessedLedger(flaky, true, () -> 1_000_000L);
        when(flaky.markAbandonedInterrupted(anyLong(), anyLong()))
                .thenThrow(new DataAccessResourceFailureException("down"))
                .thenReturn(0);

        assertThrows(DataAccessResourceFailureException.class, node::renewClaims);
        node.renewClaims();
        verify(flaky).markAbandonedInterrupted(0, 1_000_000);
        node.renewClaims();
        verify(flaky, times(2)).markAbandonedInterrupted(700_000, 1_000_000);
    }

    private static String slowHash(AtomicLong clock, String hash) {
        clock.addAndGet(2 * JpaProcessedLedger.ABANDONED_AFTER_MS);
        return hash;
    }

    private ProcessedFileStatus statusOf(String identity) {
        return newLedger(() -> 0L).statesFor("p", List.of(identity)).get(identity).status();
    }

    @SpringBootConfiguration
    @AutoConfigurationPackage
    static class TestApp {}
}
