package stirling.software.saas.payg.repository;

import java.util.Optional;

import stirling.software.proprietary.data.JpaRepository;

import stirling.software.saas.payg.wallet.WalletPolicy;

public interface WalletPolicyRepository extends JpaRepository<WalletPolicy, Long> {

    Optional<WalletPolicy> findByTeamId(Long teamId);
}
