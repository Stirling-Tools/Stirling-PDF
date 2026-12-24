package stirling.software.saas.repository;

import org.hibernate.query.NativeQuery;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;

import stirling.software.saas.model.SaasTeamExtensions;

/** See {@link SaasTeamExtensionsRepositoryCustom}. */
class SaasTeamExtensionsRepositoryCustomImpl implements SaasTeamExtensionsRepositoryCustom {

    @PersistenceContext private EntityManager entityManager;

    @Override
    public int incrementSeatsUsed(Long teamId) {
        return claim(teamId, INCREMENT_SEATS_SQL);
    }

    @Override
    public int claimEnterpriseSeat(Long teamId) {
        // READ COMMITTED takes a new snapshot per statement. Read entitlement only after any
        // wait on the seat row, so a cancellation committed during that wait is visible.
        if (entityManager
                .createNativeQuery(
                        "SELECT team_id FROM stirling_pdf.saas_team_extensions WHERE team_id = :teamId FOR UPDATE")
                .setParameter("teamId", teamId)
                .getResultList()
                .isEmpty()) return 0;
        return claim(teamId, CLAIM_ENTERPRISE_SEAT_SQL);
    }

    private int claim(Long teamId, String sql) {
        return entityManager
                .createNativeQuery(sql)
                .setParameter("teamId", teamId)
                .unwrap(NativeQuery.class)
                // The claim writes only saas_team_extensions; declaring it keeps the commit from
                // evicting every cached region. The subqueries are reads.
                .addSynchronizedEntityClass(SaasTeamExtensions.class)
                .executeUpdate();
    }
}
