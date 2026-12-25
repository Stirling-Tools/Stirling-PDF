package stirling.software.proprietary.policy.ledger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.AutoConfigurationPackage;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import stirling.software.common.cluster.ClusterBackplane;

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
        return new JpaProcessedLedger(repository, nowMillis);
    }

    // Outside the per-test transaction, whose cache would hide the bulk updates.
    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aStartingNodeLeavesOtherNodesRunsAlone() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger running = clustered(clock);
        JpaProcessedLedger dead = clustered(clock);
        assertTrue(running.claim("p", "alive.pdf", "g", null));
        assertTrue(dead.claim("p", "orphan.pdf", "g", null));

        clustered(clock).recoverInterrupted();
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("orphan.pdf"));

        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
        running.renewClaims();
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("alive.pdf"));
        assertEquals(ProcessedFileStatus.INTERRUPTED, statusOf("orphan.pdf"));

        running.settle("p", "alive.pdf", "g", null, true);
        running.renewClaims();
        assertEquals(ProcessedFileStatus.DONE, statusOf("alive.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aNodeThatLostItsClaimCannotRenewOrSettleTheNextOne() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger paused = clustered(clock);
        JpaProcessedLedger successor = clustered(clock);
        assertTrue(paused.claim("p", "slow.pdf", "g", null));

        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
        successor.recoverInterrupted();
        ClaimState interrupted =
                successor.statesFor("p", java.util.List.of("slow.pdf")).get("slow.pdf");
        assertTrue(successor.claim("p", "slow.pdf", "g", null, interrupted));

        clock.addAndGet(1_000);
        paused.renewClaims();
        paused.settle("p", "slow.pdf", "g", null, true);
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("slow.pdf"));

        successor.settle("p", "slow.pdf", "g", null, false);
        assertEquals(ProcessedFileStatus.ERROR, statusOf("slow.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aResultIsKeptWhenTheHistoryWasClearedMidRun() {
        JpaProcessedLedger node = clustered(new AtomicLong(1_000_000));
        assertTrue(node.claim("p", "cleared.pdf", "g", null));
        node.clearPolicy("p");
        node.settle("p", "cleared.pdf", "g", null, true);
        assertEquals(ProcessedFileStatus.DONE, statusOf("cleared.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aSlowReadDoesNotUseUpTheClaim() {
        AtomicLong clock = new AtomicLong(1_000_000);
        Supplier<String> slowRead =
                () -> {
                    clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
                    return "hash";
                };
        assertTrue(clustered(clock).claim("p", "large.pdf", "g", slowRead));
        clustered(clock).recoverInterrupted();
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("large.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aNodeCannotClaimAgainWhileItsLostRunIsStillGoing() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger paused = clustered(clock);
        assertTrue(paused.claim("p", "slow.pdf", "g", null));

        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
        clustered(clock).recoverInterrupted();
        ClaimState interrupted =
                paused.statesFor("p", java.util.List.of("slow.pdf")).get("slow.pdf");
        assertFalse(paused.claim("p", "slow.pdf", "g", null, interrupted));

        paused.settle("p", "slow.pdf", "g", null, true);
        assertEquals(ProcessedFileStatus.INTERRUPTED, statusOf("slow.pdf"));
        assertTrue(paused.claim("p", "slow.pdf", "g", null, interrupted));
        paused.settle("p", "slow.pdf", "g", null, true);
        assertEquals(ProcessedFileStatus.DONE, statusOf("slow.pdf"));
    }

    private ProcessedFileStatus statusOf(String identity) {
        return repository
                .findById(new ProcessedFileId("p", IdentityHasher.identityHash(identity)))
                .orElseThrow()
                .getStatus();
    }

    private JpaProcessedLedger clustered(AtomicLong clock) {
        ClusterBackplane backplane = mock(ClusterBackplane.class);
        when(backplane.shouldRunLocalCleanup()).thenReturn(false);
        JpaProcessedLedger ledger = new JpaProcessedLedger(repository, clock::get);
        ReflectionTestUtils.setField(ledger, "clusterBackplane", backplane);
        return ledger;
    }

    @SpringBootConfiguration
    @AutoConfigurationPackage
    static class TestApp {}
}
