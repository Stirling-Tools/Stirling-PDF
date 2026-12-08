package stirling.software.saas.payg.repository;

import java.util.Optional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Lock;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.data.Param;

import jakarta.persistence.LockModeType;

import stirling.software.saas.payg.policy.PaygTeamExtensions;

public interface PaygTeamExtensionsRepository extends JpaRepository<PaygTeamExtensions, Long> {

    Optional<PaygTeamExtensions> findByStripeCustomerId(String stripeCustomerId);

    /**
     * Serialises concurrent charges for one team so the per-job {@code free_units_consumed} split
     * is exact: without the lock two simultaneous jobs both draw the same remaining free unit.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT e FROM PaygTeamExtensions e WHERE e.teamId = :teamId")
    Optional<PaygTeamExtensions> findByIdForUpdate(@Param("teamId") Long teamId);
}
