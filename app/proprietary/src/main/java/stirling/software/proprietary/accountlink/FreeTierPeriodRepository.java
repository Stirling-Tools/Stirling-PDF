package stirling.software.proprietary.accountlink;

import java.time.LocalDateTime;

import jakarta.transaction.Transactional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Modifying;
import stirling.software.proprietary.data.Param;
import stirling.software.proprietary.data.Query;

public interface FreeTierPeriodRepository extends JpaRepository<FreeTierPeriod, Long> {

    /**
     * Advances the stored period stamp. The {@code <} guard makes the roll monotonic and idempotent
     * under concurrency: two threads that notice the same boundary compute the same new start, so
     * the loser's update is a no-op rather than a lost write, and a stale thread can never drag the
     * stamp backwards onto a period whose counters are already spent.
     */
    @Modifying
    @Transactional
    @Query(
            "UPDATE FreeTierPeriod p SET p.periodStart = :periodStart, p.updatedAt = :now"
                    + " WHERE p.id = :id AND p.periodStart < :periodStart")
    int rollTo(
            @Param("id") long id,
            @Param("periodStart") LocalDateTime periodStart,
            @Param("now") LocalDateTime now);
}
