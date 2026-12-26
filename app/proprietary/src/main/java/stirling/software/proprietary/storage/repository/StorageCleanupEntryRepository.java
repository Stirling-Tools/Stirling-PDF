package stirling.software.proprietary.storage.repository;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import stirling.software.proprietary.storage.model.StorageCleanupEntry;

public interface StorageCleanupEntryRepository extends JpaRepository<StorageCleanupEntry, Long> {
    List<StorageCleanupEntry> findTop50ByOrderByUpdatedAtAsc();

    /** Kept even when the caller's transaction rolls back. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    default void saveSeparately(StorageCleanupEntry entry) {
        save(entry);
    }
}
