package stirling.software.proprietary.policy.ledger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.AutoConfigurationPackage;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.springframework.scheduling.concurrent.SimpleAsyncTaskScheduler;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import stirling.software.common.cluster.ClusterBackplane;
import stirling.software.common.configuration.SchedulingConfig;

/**
 * {@link JpaProcessedLedger} against the shared contract on a real (H2) database. The inherited
 * tests run outside {@code @DataJpaTest}'s per-test transaction (the transaction attribute resolves
 * against the declaring class, the plain contract base), so every ledger call commits in its own
 * transaction as at runtime; state is wiped explicitly instead of relying on rollback.
 */
@DataJpaTest
class JpaProcessedLedgerDbTest extends ProcessedLedgerContractTest {

    @Autowired private ProcessedFileRepository repository;
    @Autowired private PlatformTransactionManager transactionManager;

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
    void inACluster_aRunThatLostItsClaimMayNotOverwriteTheFile() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger paused = clustered(clock);
        JpaProcessedLedger successor = clustered(clock);
        assertTrue(paused.claim("p", "slow.pdf", "g", null));
        assertTrue(paused.confirmClaim("p", "slow.pdf"));

        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
        successor.recoverInterrupted();
        assertFalse(paused.confirmClaim("p", "slow.pdf"));
        assertTrue(successor.claim("p", "slow.pdf", "g", null, states("slow.pdf")));
        assertFalse(paused.confirmClaim("p", "slow.pdf"));
        assertTrue(successor.confirmClaim("p", "slow.pdf"));
        successor.settle("p", "slow.pdf", "g", null, true);
        assertFalse(paused.confirmClaim("p", "slow.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aCancelledTakeoverDoesNotHandTheFileBackToTheLostRun() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger paused = clustered(clock);
        JpaProcessedLedger successor = clustered(clock);
        assertTrue(paused.claim("p", "slow.pdf", "g", null));

        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
        successor.recoverInterrupted();
        assertTrue(successor.claim("p", "slow.pdf", "g", null, states("slow.pdf")));
        cancel(successor, "slow.pdf");
        assertFalse(paused.confirmClaim("p", "slow.pdf"));

        paused.settle("p", "slow.pdf", "g", null, true);
        assertFalse(paused.allSettledDone("slow.pdf"));
        assertTrue(successor.claim("p", "slow.pdf", "g", null, states("slow.pdf")));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aRunStillSettlesWhenItsWriteRolledBack() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger node = clustered(clock);
        assertTrue(node.claim("p", "rolled.pdf", "g", null));
        clock.addAndGet(1_000);
        new TransactionTemplate(transactionManager)
                .executeWithoutResult(
                        tx -> {
                            assertTrue(node.confirmClaim("p", "rolled.pdf"));
                            tx.setRollbackOnly();
                        });
        node.settle("p", "rolled.pdf", "g", null, false);
        assertEquals(ProcessedFileStatus.ERROR, statusOf("rolled.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void aRunMayOverwriteTheFileWhenItsHistoryWasClearedOrOnASingleNode() {
        JpaProcessedLedger node = clustered(new AtomicLong(1_000_000));
        assertTrue(node.claim("p", "cleared.pdf", "g", null));
        node.clearPolicy("p");
        assertTrue(node.confirmClaim("p", "cleared.pdf"));

        JpaProcessedLedger single = new JpaProcessedLedger(repository);
        assertTrue(single.claim("p", "single.pdf", "g", null));
        assertTrue(single.confirmClaim("p", "single.pdf"));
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
    void inACluster_aRenewalSavedDespiteAnErrorKeepsTheClaim() {
        AtomicLong clock = new AtomicLong(1_000_000);
        ProcessedFileRepository flaky =
                mock(ProcessedFileRepository.class, delegatesTo(repository));
        doAnswer(
                        call -> {
                            call.getMethod().invoke(repository, call.getArguments());
                            throw new IllegalStateException("connection lost after the commit");
                        })
                .doAnswer(call -> call.getMethod().invoke(repository, call.getArguments()))
                .when(flaky)
                .renewClaim(anyString(), anyString(), anyCollection(), anyLong());
        JpaProcessedLedger node = clustered(flaky, clock);
        assertTrue(node.claim("p", "a.pdf", "g", null));

        clock.addAndGet(60_000);
        node.renewClaims();
        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS);
        node.renewClaims();
        clock.addAndGet(1_000);
        clustered(clock).recoverInterrupted();
        assertEquals(ProcessedFileStatus.PROCESSING, statusOf("a.pdf"));
        node.settle("p", "a.pdf", "g", null, true);
        assertEquals(ProcessedFileStatus.DONE, statusOf("a.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aSecondSweepCannotClaimAFileTheFirstIsClaiming() {
        JpaProcessedLedger node = clustered(new AtomicLong(1_000_000));
        AtomicBoolean second = new AtomicBoolean(true);
        Supplier<String> slowRead =
                () -> {
                    second.set(node.claim("p", "a.pdf", "g", null));
                    return "hash";
                };
        assertTrue(node.claim("p", "a.pdf", "g", slowRead));
        assertFalse(second.get());
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_cancellingFreesTheFileButNotAnotherNodesFailure() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger node = clustered(clock);
        JpaProcessedLedger other = clustered(clock);
        for (String file : List.of("own.pdf", "recovered.pdf", "retried.pdf")) {
            assertTrue(node.claim("p", file, "g", null));
        }
        cancel(node, "own.pdf");
        assertNull(states("own.pdf"));

        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
        other.recoverInterrupted();
        cancel(node, "recovered.pdf");
        assertNull(states("recovered.pdf"));

        assertTrue(other.claim("p", "retried.pdf", "g", null, states("retried.pdf")));
        other.settle("p", "retried.pdf", "g", null, false);
        cancel(node, "retried.pdf");
        assertEquals(ProcessedFileStatus.ERROR, statusOf("retried.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aRunStartedWhileACancelEndsKeepsItsResult() {
        JpaProcessedLedger node = clustered(new AtomicLong(1_000_000));
        assertTrue(node.claim("p", "a.pdf", "g", null));
        node.settleCancelled(
                "p",
                "a.pdf",
                () -> {
                    node.settle("p", "a.pdf", "g", null, false);
                    assertTrue(node.claim("p", "a.pdf", "g", null));
                    node.settle("p", "a.pdf", "g", null, true);
                });
        assertEquals(ProcessedFileStatus.DONE, statusOf("a.pdf"));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void inACluster_aFileCannotBeClaimedWhileItsCancelIsPending() {
        AtomicLong clock = new AtomicLong(1_000_000);
        JpaProcessedLedger node = clustered(clock);
        assertTrue(node.claim("p", "a.pdf", "g", null));
        clock.addAndGet(JpaProcessedLedger.ABANDONED_AFTER_MS + 1);
        clustered(clock).recoverInterrupted();
        ClaimState interrupted = states("a.pdf");
        node.settleCancelled(
                "p",
                "a.pdf",
                () -> {
                    // The moment in settle after the claim is dropped and before the cancel is read
                    ((Map<?, ?>) ReflectionTestUtils.getField(node, "ownClaims")).clear();
                    assertFalse(node.claim("p", "a.pdf", "g", null, interrupted));
                });
        assertTrue(node.claim("p", "a.pdf", "g", null, interrupted));
    }

    @Test
    void claimsAreRenewedWhileAnotherJobHoldsTheSharedThread() throws Exception {
        CountDownLatch held = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch renewed = new CountDownLatch(1);
        ClusterBackplane backplane = mock(ClusterBackplane.class);
        when(backplane.shouldRunLocalCleanup())
                .thenAnswer(
                        call -> {
                            renewed.countDown();
                            return true;
                        });
        JpaProcessedLedger node = clustered(new AtomicLong(1_000_000));
        ReflectionTestUtils.setField(node, "clusterBackplane", backplane);
        ScheduledAnnotationBeanPostProcessor jobs = new ScheduledAnnotationBeanPostProcessor();
        try (SimpleAsyncTaskScheduler scheduler =
                (SimpleAsyncTaskScheduler) new SchedulingConfig().taskScheduler()) {
            scheduler.scheduleWithFixedDelay(
                    () -> {
                        held.countDown();
                        try {
                            release.await();
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                    },
                    Duration.ofMinutes(1));
            assertTrue(held.await(10, TimeUnit.SECONDS));
            jobs.setScheduler(scheduler);
            jobs.postProcessAfterInitialization(node, "ledger");
            jobs.afterSingletonsInstantiated();
            assertTrue(renewed.await(10, TimeUnit.SECONDS));
        } finally {
            release.countDown();
            jobs.destroy();
        }
    }

    private static void cancel(JpaProcessedLedger node, String file) {
        node.settleCancelled("p", file, () -> node.settle("p", file, "g", null, false));
    }

    private ClaimState states(String file) {
        return clustered(new AtomicLong()).statesFor("p", List.of(file)).get(file);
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
        return clustered(repository, clock);
    }

    private static JpaProcessedLedger clustered(
            ProcessedFileRepository repository, AtomicLong clock) {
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
