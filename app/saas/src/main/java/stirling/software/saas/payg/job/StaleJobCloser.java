package stirling.software.saas.payg.job;

import java.util.concurrent.atomic.AtomicBoolean;

import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.saas.payg.charge.JobChargeService;

/**
 * Closes jobs idle for longer than the workflow window, so API users never have to, and meters any
 * a stopped request left behind. Runs on every server; each batch goes to only one of them.
 */
@Component
@Profile("saas")
@RequiredArgsConstructor
@Slf4j
public class StaleJobCloser {

    static final int BATCH = 100;

    private final JobChargeService chargeService;
    private final AtomicBoolean running = new AtomicBoolean();

    @Scheduled(fixedRateString = "${payg.job.stale-close-interval-ms:60000}")
    public void closeStale() {
        // A fixed rate does not wait for the last run, and overlapping ones use up the pool
        if (!running.compareAndSet(false, true)) {
            return;
        }
        int closed = 0;
        try {
            int batch;
            do {
                batch = chargeService.closeStale(BATCH);
                closed += batch;
            } while (batch == BATCH);
        } catch (RuntimeException e) {
            log.warn("Could not close idle jobs, will retry: {}", e.getMessage());
        } finally {
            running.set(false);
        }
        if (closed > 0) {
            log.info("StaleJobCloser closed {} job(s) idle past the workflow window.", closed);
        }
    }
}
