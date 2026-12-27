package stirling.software.proprietary.security.database.repository;

import java.time.Instant;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import jakarta.transaction.Transactional;

import stirling.software.proprietary.security.model.SessionEntity;

public interface SessionRepository extends JpaRepository<SessionEntity, String> {
    List<SessionEntity> findByPrincipalName(String principalName);

    List<SessionEntity> findByExpired(boolean expired);

    SessionEntity findBySessionId(String sessionId);

    @Modifying
    @Transactional
    @Query(
            "UPDATE SessionEntity s SET s.expired = :expired, s.lastRequest = :lastRequest WHERE s.principalName = :principalName")
    void saveByPrincipalName(
            @Param("expired") boolean expired,
            @Param("lastRequest") Instant lastRequest,
            @Param("principalName") String principalName);

    @Query(
            "SELECT t.id as teamId, MAX(s.lastRequest) as lastActivity "
                    + "FROM stirling.software.proprietary.model.Team t "
                    + "LEFT JOIN t.users u "
                    + "LEFT JOIN SessionEntity s ON u.username = s.principalName "
                    + "GROUP BY t.id")
    List<Object[]> findLatestActivityByTeam();

    @Query(
            "SELECT u.username as username, MAX(s.lastRequest) as lastRequest "
                    + "FROM stirling.software.proprietary.security.model.User u "
                    + "LEFT JOIN SessionEntity s ON u.username = s.principalName "
                    + "WHERE u.team.id = :teamId "
                    + "GROUP BY u.username")
    List<Object[]> findLatestSessionByTeamId(@Param("teamId") Long teamId);

    /** Latest request instant per principal. */
    @Query(
            "SELECT s.principalName, MAX(s.lastRequest) FROM SessionEntity s GROUP BY s.principalName")
    List<Object[]> findLatestRequestPerPrincipal();

    /** Principals with a live (non-expired, within-window) session. */
    @Query(
            "SELECT DISTINCT s.principalName FROM SessionEntity s "
                    + "WHERE s.expired = false AND s.lastRequest > :cutoff")
    List<String> findActivePrincipalsSince(@Param("cutoff") Instant cutoff);

    /** Flag timed-out sessions as expired. */
    @Modifying
    @Transactional
    @Query(
            "UPDATE SessionEntity s SET s.expired = true "
                    + "WHERE s.expired = false AND s.lastRequest < :cutoff")
    int expireOlderThan(@Param("cutoff") Instant cutoff);

    /** Purge long-expired sessions to bound table growth, sparing ids matching keepPattern. */
    @Modifying
    @Transactional
    @Query(
            "DELETE FROM SessionEntity s WHERE s.expired = true AND s.lastRequest < :cutoff "
                    + "AND s.sessionId NOT LIKE :keepPattern")
    int deleteExpiredOlderThan(
            @Param("cutoff") Instant cutoff, @Param("keepPattern") String keepPattern);

    @Modifying
    @Transactional
    @Query(
            "UPDATE SessionEntity s SET s.principalName = :newName "
                    + "WHERE s.principalName = :previousName")
    int renamePrincipal(
            @Param("previousName") String previousName, @Param("newName") String newName);

    @Modifying
    @Transactional
    @Query("DELETE FROM SessionEntity s WHERE s.principalName = :principalName")
    int deleteByPrincipalName(@Param("principalName") String principalName);
}
