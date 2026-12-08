package stirling.software.proprietary.mcp.oauth.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import jakarta.transaction.Transactional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Modifying;
import stirling.software.proprietary.data.Param;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.mcp.oauth.model.McpOAuthGrant;

public interface McpOAuthGrantRepository extends JpaRepository<McpOAuthGrant, Long> {

    Optional<McpOAuthGrant> findByUsernameAndClientId(String username, String clientId);

    @Modifying
    @Transactional
    @Query("update McpOAuthGrant g set g.lastUsedAt = :now where g.id = :id")
    int touch(@Param("id") Long id, @Param("now") Instant now);

    @Modifying
    @Transactional
    void deleteByUsernameAndClientId(String username, String clientId);

    List<McpOAuthGrant> findByUsernameOrderByCreatedAtDesc(String username);
}
