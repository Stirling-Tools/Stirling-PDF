package stirling.software.saas.payg.repository;

import java.util.Optional;

import stirling.software.saas.payg.policy.PaygTeamExtensions;

/** Row lock that never hands back a copy read before the lock was taken. */
public interface PaygTeamExtensionsLock {

    /** Locks the team's row for the rest of the transaction and returns its current state. */
    Optional<PaygTeamExtensions> findByIdForUpdate(Long teamId);
}
