package stirling.software.proprietary.accountlink;

import stirling.software.proprietary.data.JpaRepository;

/** Persistence for the singleton {@link AccountLinkSyncState} (combined billing). */
public interface AccountLinkSyncStateRepository extends JpaRepository<AccountLinkSyncState, Long> {}
