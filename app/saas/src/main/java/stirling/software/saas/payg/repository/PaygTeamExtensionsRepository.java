package stirling.software.saas.payg.repository;

import java.time.LocalDateTime;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import stirling.software.saas.payg.policy.PaygTeamExtensions;

public interface PaygTeamExtensionsRepository
        extends JpaRepository<PaygTeamExtensions, Long>, PaygTeamExtensionsLock {

    Optional<PaygTeamExtensions> findByStripeCustomerId(String stripeCustomerId);

    /**
     * Takes {@code units} from the current term in one statement, or changes nothing and returns 0.
     * Run it last: the row stays locked until commit.
     */
    @Modifying(flushAutomatically = true)
    @Query(
            "UPDATE PaygTeamExtensions e SET e.freeUnitsRemaining = e.freeUnitsRemaining - :units,"
                    + " e.version = COALESCE(e.version, 0) + 1, e.updatedAt = local datetime"
                    + " WHERE e.teamId = :teamId AND e.freeUnitsRemaining >= :units"
                    + " AND e.freeUnitsGranted = :granted AND e.freeUnitsPeriodStart = :start"
                    + " AND e.freeUnitsPeriodEnd = :end")
    int drawFreeUnits(
            @Param("teamId") Long teamId,
            @Param("units") long units,
            @Param("granted") long granted,
            @Param("start") LocalDateTime start,
            @Param("end") LocalDateTime end);
}
