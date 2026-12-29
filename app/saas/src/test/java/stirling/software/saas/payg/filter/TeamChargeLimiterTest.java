package stirling.software.saas.payg.filter;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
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
    void busyTeamWaitsWhileOthersCarryOnAndFailuresGiveTheSlotBack() throws Exception {
        CompletableFuture<Void> release = new CompletableFuture<>();
        AtomicInteger started = new AtomicInteger();
        CountDownLatch busy = new CountDownLatch(TeamChargeLimiter.CHARGES_PER_TEAM);
        TeamChargeLimiter.Charge failing =
                () -> {
                    started.incrementAndGet();
                    busy.countDown();
                    release.join();
                    throw new IOException("test");
                };

        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 20; i++) {
                threads.submit(() -> limiter.run(1L, failing));
            }
            try {
                assertThat(busy.await(10, TimeUnit.SECONDS)).isTrue();
                for (Long other : new Long[] {2L, null}) {
                    assertThat(threads.submit(() -> limiter.run(other, () -> OUTCOME)))
                            .succeedsWithin(Duration.ofSeconds(10));
                }
                assertThat(started).hasValueLessThanOrEqualTo(TeamChargeLimiter.CHARGES_PER_TEAM);
            } finally {
                release.complete(null);
            }
        }

        assertThat(started).hasValue(20);
        assertThat(limiter.run(1L, () -> OUTCOME)).isEqualTo(OUTCOME);
    }
}
