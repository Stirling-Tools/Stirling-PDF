package stirling.software.saas.procurement.repository;

import java.util.List;
import java.util.Optional;

import stirling.software.proprietary.data.JpaRepository;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.data.Param;

import stirling.software.saas.procurement.model.ProcurementAgreementSignature;

public interface ProcurementAgreementSignatureRepository
        extends JpaRepository<ProcurementAgreementSignature, Long> {

    Optional<ProcurementAgreementSignature> findFirstByDealIdOrderBySignedAtDesc(Long dealId);

    Optional<ProcurementAgreementSignature> findFirstByQuoteIdOrderBySignedAtDesc(Long quoteId);

    /**
     * Version labels of a deal's signatures, newest first. Projects just the label column so the
     * frequently-polled snapshot never loads the PDF bytes. A signature means the agreement is
     * signed; the PDF is resolved (stored or re-rendered) at download time.
     */
    @Query(
            "SELECT s.documentLabel FROM ProcurementAgreementSignature s"
                    + " WHERE s.dealId = :dealId"
                    + " ORDER BY s.signedAt DESC")
    List<String> findSignedLabels(@Param("dealId") Long dealId);
}
