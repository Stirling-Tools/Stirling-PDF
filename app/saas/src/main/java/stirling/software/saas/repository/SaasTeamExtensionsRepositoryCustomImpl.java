package stirling.software.saas.repository;

import org.hibernate.query.NativeQuery;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;

/** See {@link SaasTeamExtensionsRepositoryCustom}. */
class SaasTeamExtensionsRepositoryCustomImpl implements SaasTeamExtensionsRepositoryCustom {

    @PersistenceContext private EntityManager entityManager;

    @Override
    public int incrementSeatsUsed(Long teamId) {
        return claim(teamId, INCREMENT_SEATS_SQL);
    }

    @Override
    public int claimEnterpriseSeat(Long teamId) {
        return claim(teamId, CLAIM_ENTERPRISE_SEAT_SQL);
    }

    private int claim(Long teamId, String sql) {
        return entityManager
                .createNativeQuery(sql)
                .setParameter("teamId", teamId)
                .unwrap(NativeQuery.class)
                // The claim writes only saas_team_extensions; declaring it keeps the commit from
                // evicting every cached region. The subqueries are reads.
                .addSynchronizedQuerySpace("saas_team_extensions")
                .executeUpdate();
    }
}
