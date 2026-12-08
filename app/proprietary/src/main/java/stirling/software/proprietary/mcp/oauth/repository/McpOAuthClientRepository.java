package stirling.software.proprietary.mcp.oauth.repository;

import java.time.Instant;
import java.util.List;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Pageable;
import stirling.software.proprietary.data.Param;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.mcp.oauth.model.McpOAuthClient;

public interface McpOAuthClientRepository extends JpaRepository<McpOAuthClient, String> {

    /** Registrations that never completed a sign-in and are older than {@code cutoff}. */
    @Query(
            "select c from McpOAuthClient c where c.dynamicallyRegistered = true and c.lastUsedAt"
                    + " is null and c.createdAt < :cutoff and not exists (select g from"
                    + " McpOAuthGrant g where g.clientId = c.clientId)")
    List<McpOAuthClient> findUnusedRegistrations(@Param("cutoff") Instant cutoff, Pageable page);
}
