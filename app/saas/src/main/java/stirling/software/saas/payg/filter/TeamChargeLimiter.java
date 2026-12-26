package stirling.software.saas.payg.filter;

import java.io.IOException;
import java.util.concurrent.Semaphore;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;

import stirling.software.saas.payg.charge.ChargeOutcome;

/**
 * Caps how many calls one team can charge at once on this server. The rest wait here, without a
 * database connection, so a busy team cannot take the whole pool.
 */
class TeamChargeLimiter {

    static final int CHARGES_PER_TEAM = 2;

    interface Charge {
        ChargeOutcome run() throws IOException;
    }

    // Weak values: a team's entry lives only while one of its calls is charging or waiting.
    private final Cache<Long, Semaphore> slots = Caffeine.newBuilder().weakValues().build();

    ChargeOutcome run(Long teamId, Charge charge) throws IOException {
        if (teamId == null) {
            return charge.run();
        }
        Semaphore slot = slots.get(teamId, id -> new Semaphore(CHARGES_PER_TEAM, true));
        slot.acquireUninterruptibly();
        try {
            return charge.run();
        } finally {
            slot.release();
        }
    }
}
