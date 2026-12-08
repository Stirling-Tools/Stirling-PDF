package stirling.software.proprietary.workflow.repository;

import java.util.Optional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Param;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.workflow.model.UserServerCertificateEntity;

public interface UserServerCertificateRepository
        extends JpaRepository<UserServerCertificateEntity, Long> {

    @Query("SELECT c FROM UserServerCertificateEntity c WHERE c.user.id = :userId")
    Optional<UserServerCertificateEntity> findByUserId(@Param("userId") Long userId);

    @Query("SELECT c FROM UserServerCertificateEntity c WHERE c.user.username = :username")
    Optional<UserServerCertificateEntity> findByUsername(@Param("username") String username);

    boolean existsByUserId(Long userId);
}
