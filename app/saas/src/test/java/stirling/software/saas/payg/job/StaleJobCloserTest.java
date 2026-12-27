package stirling.software.saas.payg.job;

import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;

import stirling.software.saas.payg.charge.JobChargeService;

class StaleJobCloserTest {

    private final JobChargeService chargeService = mock(JobChargeService.class);
    private final StaleJobCloser closer = new StaleJobCloser(chargeService);

    @Test
    void goesOnUntilABatchIsNotFull() {
        when(chargeService.closeStale(StaleJobCloser.BATCH))
                .thenReturn(StaleJobCloser.BATCH, StaleJobCloser.BATCH, 3);

        closer.closeStale();

        verify(chargeService, times(3)).closeStale(StaleJobCloser.BATCH);
    }

    @Test
    void aFailedRunIsTriedAgainOnTheNextTick() {
        when(chargeService.closeStale(anyInt()))
                .thenThrow(new RuntimeException("db"))
                .thenReturn(0);

        closer.closeStale();
        closer.closeStale();

        verify(chargeService, times(2)).closeStale(anyInt());
    }

    @Test
    void aRunDoesNotStartWhileTheLastOneIsStillGoing() throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        when(chargeService.closeStale(anyInt()))
                .thenAnswer(
                        call -> {
                            started.countDown();
                            finish.await(10, TimeUnit.SECONDS);
                            return 0;
                        });
        Thread slow = Thread.ofVirtual().start(closer::closeStale);
        started.await(10, TimeUnit.SECONDS);

        closer.closeStale();
        verify(chargeService, times(1)).closeStale(anyInt());

        finish.countDown();
        slow.join();
        closer.closeStale();
        verify(chargeService, times(2)).closeStale(anyInt());
    }
}
