package stirling.software.proprietary.security.database.repository;

import java.util.Set;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.security.model.Authority;

public interface AuthorityRepository extends JpaRepository<Authority, Long> {
    // Set<Authority> findByUsername(String username);
    Set<Authority> findByUser_Username(String username);

    Authority findByUserId(long user_id);
}
