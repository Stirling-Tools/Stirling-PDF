package stirling.software.saas.repository;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import jakarta.persistence.LockModeType;

import stirling.software.proprietary.security.model.User;
import stirling.software.saas.model.SupabaseUser;

public interface SupabaseUserRepository extends JpaRepository<SupabaseUser, UUID> {

    /**
     * The local user linked to {@code supabaseId}, with its team and authorities, only while the
     * Supabase {@code auth.users} row still exists: a deleted Supabase account resolves to empty in
     * the same single statement that loads the user.
     */
    @Query(
            "SELECT u FROM User u LEFT JOIN FETCH u.team LEFT JOIN FETCH u.authorities"
                    + " WHERE u.supabaseId = :supabaseId"
                    + " AND EXISTS (SELECT 1 FROM SupabaseUser s WHERE s.id = u.supabaseId)")
    Optional<User> findLinkedUser(@Param("supabaseId") UUID supabaseId);

    /** Row-locking read that serialises first-request provisioning of one account. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM SupabaseUser s WHERE s.id = :id")
    Optional<SupabaseUser> lockById(@Param("id") UUID id);

    /**
     * Anonymous users created before the cut-off date. Used by the cleanup job to drop stale
     * anonymous sessions in batch (avoids long-running transactions on a single big delete).
     */
    @Query(
            "SELECT s.id FROM SupabaseUser s WHERE s.isAnonymous = true AND s.createdAt < :cutoffDate")
    Stream<UUID> findByCreatedAtBeforeAndIsAnonymousTrue(
            @Param("cutoffDate") LocalDateTime cutoffDate);

    /** Last sign-in per Supabase id. An id with no {@code auth.users} row is simply absent. */
    @Query(
            "SELECT s.id AS id, s.lastSignInAt AS lastSignInAt FROM SupabaseUser s"
                    + " WHERE s.id IN :ids")
    List<LastSignIn> findLastSignIns(@Param("ids") Collection<UUID> ids);

    interface LastSignIn {
        UUID getId();

        Instant getLastSignInAt();
    }

    @Modifying(clearAutomatically = true)
    @Query("DELETE FROM SupabaseUser u WHERE u.id IN :ids")
    void deleteAllByIdInBatch(@Param("ids") List<UUID> ids);
}
