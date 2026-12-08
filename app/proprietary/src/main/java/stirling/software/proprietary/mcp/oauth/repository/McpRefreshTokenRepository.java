package stirling.software.proprietary.mcp.oauth.repository;

import java.time.Instant;

import jakarta.transaction.Transactional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Modifying;
import stirling.software.proprietary.data.Param;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.mcp.oauth.model.McpRefreshToken;

public interface McpRefreshTokenRepository extends JpaRepository<McpRefreshToken, String> {

    /** Consumes an unexpired refresh token once, across every server node. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query(
            "update McpRefreshToken t set t.consumedAt = :now where t.tokenHash = :hash"
                    + " and t.consumedAt is null and t.expiresAt > :now")
    int consume(@Param("hash") String tokenHash, @Param("now") Instant now);

    @Modifying
    @Transactional
    void deleteByUsernameAndClientId(String username, String clientId);

    @Modifying
    @Transactional
    @Query("delete from McpRefreshToken t where t.expiresAt < :cutoff")
    int deleteExpired(@Param("cutoff") Instant cutoff);
}
