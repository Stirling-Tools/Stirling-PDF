package stirling.software.proprietary.policy.migration;

import stirling.software.proprietary.data.JpaRepository;

public interface CompletedMigrationRepository extends JpaRepository<CompletedMigration, String> {}
