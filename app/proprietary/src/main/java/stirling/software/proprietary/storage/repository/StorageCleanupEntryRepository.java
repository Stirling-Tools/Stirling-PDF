package stirling.software.proprietary.storage.repository;

import java.util.List;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.storage.model.StorageCleanupEntry;

public interface StorageCleanupEntryRepository extends JpaRepository<StorageCleanupEntry, Long> {
    List<StorageCleanupEntry> findTop50ByOrderByUpdatedAtAsc();
}
