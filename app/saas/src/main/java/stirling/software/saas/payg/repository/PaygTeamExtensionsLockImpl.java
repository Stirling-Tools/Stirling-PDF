package stirling.software.saas.payg.repository;

import java.util.Optional;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import jakarta.persistence.PersistenceContext;

import stirling.software.saas.payg.policy.PaygTeamExtensions;

public class PaygTeamExtensionsLockImpl implements PaygTeamExtensionsLock {

    @PersistenceContext private EntityManager entityManager;

    @Override
    public Optional<PaygTeamExtensions> findByIdForUpdate(Long teamId) {
        PaygTeamExtensions ext = entityManager.find(PaygTeamExtensions.class, teamId);
        if (ext == null) {
            return Optional.empty();
        }
        // Refresh discards unsaved changes, so write any earlier charge in this transaction first.
        entityManager.flush();
        entityManager.refresh(ext, LockModeType.PESSIMISTIC_WRITE);
        return Optional.of(ext);
    }
}
