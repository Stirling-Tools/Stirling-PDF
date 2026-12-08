package stirling.software.proprietary.repository;

import jakarta.persistence.EntityManager;
import jakarta.transaction.Transactional;

import stirling.software.proprietary.model.ToolUsageStat;

/** See {@link ToolUsageStatRepositoryCustom}. */
@jakarta.enterprise.context.ApplicationScoped
class ToolUsageStatRepositoryCustomImpl implements ToolUsageStatRepositoryCustom {

    @jakarta.inject.Inject private EntityManager entityManager;

    @Override
    @Transactional
    public void insertCount(
            String principal, String fromTool, String toolKey, long epochDay, long delta) {
        entityManager.persist(new ToolUsageStat(principal, fromTool, toolKey, epochDay, delta));
        // Flush so a losing racer's primary-key violation surfaces here, where the caller's catch
        // falls back to incrementing the winner's row.
        entityManager.flush();
        entityManager.clear();
    }
}
