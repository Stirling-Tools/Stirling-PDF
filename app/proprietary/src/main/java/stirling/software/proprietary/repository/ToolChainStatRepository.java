package stirling.software.proprietary.repository;

import java.util.Collection;
import java.util.List;

import jakarta.transaction.Transactional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Modifying;
import stirling.software.proprietary.data.Pageable;
import stirling.software.proprietary.data.Param;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.model.ToolChainStat;
import stirling.software.proprietary.model.ToolChainStatId;

/**
 * Aggregates return rows of [chainKey, chainLength, totalCount] ordered by count, so the caller can
 * take the top N workflows without loading the table.
 */
public interface ToolChainStatRepository
        extends JpaRepository<ToolChainStat, ToolChainStatId>, ToolChainStatRepositoryCustom {

    String SELECT_TOP =
            "SELECT c.chainKey, MAX(c.chainLength), SUM(c.count) FROM ToolChainStat c WHERE ";

    String GROUP_ORDER =
            " GROUP BY c.chainKey HAVING SUM(c.count) >= :minRuns"
                    + " ORDER BY SUM(c.count) DESC, c.chainKey ASC";

    String SUM_MULTI_STEP_RUNS =
            "SELECT COALESCE(SUM(c.count), 0) FROM ToolChainStat c WHERE c.chainLength = 2"
                    + " AND c.epochDay >= :cutoff";

    @Query(
            SELECT_TOP
                    + "c.principal = :principal AND c.epochDay >= :cutoff "
                    + "AND c.chainLength >= :minLength"
                    + GROUP_ORDER)
    List<Object[]> topByPrincipal(
            @Param("principal") String principal,
            @Param("cutoff") long cutoff,
            @Param("minLength") int minLength,
            @Param("minRuns") long minRuns,
            Pageable pageable);

    @Query(
            SELECT_TOP
                    + "c.principal IN :principals AND c.epochDay >= :cutoff "
                    + "AND c.chainLength >= :minLength"
                    + GROUP_ORDER)
    List<Object[]> topByPrincipals(
            @Param("principals") Collection<String> principals,
            @Param("cutoff") long cutoff,
            @Param("minLength") int minLength,
            @Param("minRuns") long minRuns,
            Pageable pageable);

    @Query(SELECT_TOP + "c.epochDay >= :cutoff AND c.chainLength >= :minLength" + GROUP_ORDER)
    List<Object[]> topGlobal(
            @Param("cutoff") long cutoff,
            @Param("minLength") int minLength,
            @Param("minRuns") long minRuns,
            Pageable pageable);

    @Query(SUM_MULTI_STEP_RUNS + " AND c.principal = :principal")
    long countMultiStepRunsByPrincipal(
            @Param("principal") String principal, @Param("cutoff") long cutoff);

    @Query(SUM_MULTI_STEP_RUNS + " AND c.principal IN :principals")
    long countMultiStepRunsByPrincipals(
            @Param("principals") Collection<String> principals, @Param("cutoff") long cutoff);

    @Query(SUM_MULTI_STEP_RUNS)
    long countMultiStepRunsGlobal(@Param("cutoff") long cutoff);

    /** Returns 0 when today's row does not exist yet, telling the caller to insert it. */
    @Modifying(clearAutomatically = true)
    @Transactional
    @Query(
            "UPDATE ToolChainStat c SET c.count = c.count + :delta "
                    + "WHERE c.principal = :principal AND c.chainKey = :chainKey "
                    + "AND c.epochDay = :epochDay")
    int incrementCount(
            @Param("principal") String principal,
            @Param("chainKey") String chainKey,
            @Param("epochDay") long epochDay,
            @Param("delta") long delta);

    @Modifying(clearAutomatically = true)
    @Transactional
    @Query("DELETE FROM ToolChainStat c WHERE c.epochDay < :cutoff")
    int deleteOlderThan(@Param("cutoff") long cutoff);

    // Erasure: rows key on the raw username, so a recreated name would inherit the history.
    // No clearAutomatically: a clear would detach the User deleteUser deletes right after this.
    @Modifying
    @Transactional
    @Query("DELETE FROM ToolChainStat c WHERE c.principal = :principal")
    int deleteByPrincipal(@Param("principal") String principal);
}
