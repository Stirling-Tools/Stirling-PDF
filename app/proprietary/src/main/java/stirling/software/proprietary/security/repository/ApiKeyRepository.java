package stirling.software.proprietary.security.repository;

import java.util.List;
import java.util.Optional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.security.model.ApiKey;

public interface ApiKeyRepository extends JpaRepository<ApiKey, Long> {

    Optional<ApiKey> findByKeyHash(String keyHash);

    boolean existsByKeyHash(String keyHash);

    List<ApiKey> findByOwnerUserIdOrderByCreatedAtDesc(Long ownerUserId);
}
