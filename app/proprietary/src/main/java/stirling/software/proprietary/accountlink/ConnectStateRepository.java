package stirling.software.proprietary.accountlink;

import stirling.software.proprietary.data.JpaRepository;

/** Data access for the singleton {@link ConnectState} row. */
public interface ConnectStateRepository extends JpaRepository<ConnectState, Long> {}
