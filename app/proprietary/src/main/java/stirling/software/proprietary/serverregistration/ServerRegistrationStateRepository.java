package stirling.software.proprietary.serverregistration;

import jakarta.persistence.LockModeType;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Lock;

/**
 * Local state only; this repository never accesses cloud registration or Team entitlement tables.
 */
public interface ServerRegistrationStateRepository
        extends JpaRepository<ServerRegistrationState, Long> {
    /** Serializes reservations and acknowledgements across reporters sharing the database. */
    @Override
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    java.util.Optional<ServerRegistrationState> findById(Long id);
}
