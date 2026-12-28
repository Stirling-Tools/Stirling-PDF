package stirling.software.saas.payg.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.Test;

import stirling.software.saas.payg.charge.ChargeOutcome;

class TeamChargeLimiterTest {

    private static final ChargeOutcome OUTCOME =
            new ChargeOutcome(UUID.randomUUID(), 1, ChargeOutcome.Disposition.OPENED);

    private final TeamChargeLimiter limiter = new TeamChargeLimiter();

    @Test
    void busyTeamWaitsWhileOtherTeamsCarryOn() throws Exception {
        CountDownLatch entered = new CountDownLatch(TeamChargeLimiter.CHARGES_PER_TEAM);
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger running = new AtomicInteger();
        AtomicInteger most = new AtomicInteger();
        AtomicInteger done = new AtomicInteger();

        try (ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 20; i++) {
                threads.submit(
                        () ->
                                limiter.run(
                                        1L,
                                        () -> {
                                            most.accumulateAndGet(
                                                    running.incrementAndGet(), Math::max);
                                            entered.countDown();
                                            await(release);
                                            running.decrementAndGet();
                                            done.incrementAndGet();
                                            return OUTCOME;
                                        }));
            }
            try {
                assertThat(entered.await(10, TimeUnit.SECONDS)).isTrue();

                assertThat(threads.submit(() -> limiter.run(2L, () -> OUTCOME)))
                        .succeedsWithin(Duration.ofSeconds(10));
                assertThat(threads.submit(() -> limiter.run(null, () -> OUTCOME)))
                        .succeedsWithin(Duration.ofSeconds(10));
            } finally {
                release.countDown();
            }
        }

        assertThat(done).hasValue(20);
        assertThat(most).hasValue(TeamChargeLimiter.CHARGES_PER_TEAM);
    }

    @Test
    void failedChargesGiveTheirSlotBack() throws Exception {
        for (int i = 0; i < 5; i++) {
            assertThatThrownBy(
                            () ->
                                    limiter.run(
                                            1L,
                                            () -> {
                                                throw new IOException("test");
                                            }))
                    .isInstanceOf(IOException.class);
        }
        assertThat(limiter.run(1L, () -> OUTCOME)).isEqualTo(OUTCOME);
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }
}
