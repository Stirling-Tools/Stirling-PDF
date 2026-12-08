package stirling.software.saas.procurement.repository;

import java.util.List;

import stirling.software.proprietary.data.JpaRepository;

import stirling.software.saas.procurement.model.ProcurementQuote;

public interface ProcurementQuoteRepository extends JpaRepository<ProcurementQuote, Long> {

    List<ProcurementQuote> findByDealIdOrderByCreatedAtDesc(Long dealId);
}
