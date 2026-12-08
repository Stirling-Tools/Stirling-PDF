package stirling.software.proprietary.storage.repository;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.storage.model.StoredFileBlob;

public interface StoredFileBlobRepository extends JpaRepository<StoredFileBlob, String> {}
