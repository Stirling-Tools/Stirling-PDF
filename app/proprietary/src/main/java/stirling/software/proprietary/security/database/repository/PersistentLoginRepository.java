package stirling.software.proprietary.security.database.repository;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.security.model.PersistentLogin;

public interface PersistentLoginRepository extends JpaRepository<PersistentLogin, String> {
    void deleteByUsername(String username);
}
