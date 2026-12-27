package stirling.software.saas.payg.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import stirling.software.saas.payg.shadow.PaygShadowCharge;

public interface PaygShadowChargeRepository extends JpaRepository<PaygShadowCharge, Long> {

    @Query(
            "SELECT s FROM PaygShadowCharge s"
                    + " WHERE s.occurredAt >= :from AND s.occurredAt < :to"
                    + " ORDER BY s.occurredAt DESC")
    List<PaygShadowCharge> findInWindow(
            @Param("from") LocalDateTime from, @Param("to") LocalDateTime to);

    /**
     * The shadow row written when the given process was opened. At most one row per {@code jobId}
     * exists by construction — {@code openProcess} writes exactly one row on OPENED and zero on
     * JOINED — so callers can treat the result as a single optional. Returns the first row by id
     * defensively if a duplicate ever appears.
     */
    Optional<PaygShadowCharge> findFirstByJobIdOrderByIdAsc(UUID jobId);

    /** Those of {@code jobIds} whose team is billed through Stripe, which has not had them yet. */
    @Query(
            "SELECT DISTINCT s.jobId FROM PaygShadowCharge s, PaygTeamExtensions t"
                    + " WHERE s.jobId IN :jobIds AND t.teamId = s.teamId"
                    + " AND t.paygSubscriptionId IS NOT NULL"
                    + " AND NOT EXISTS (SELECT 1 FROM PaygMeterEventLog e"
                    + " WHERE e.idempotencyKey = CONCAT('process:', CAST(s.jobId AS string), ':close')"
                    + " AND e.postedToStripeAt IS NOT NULL)")
    List<UUID> findUnmeteredJobIds(@Param("jobIds") Collection<UUID> jobIds);

    /**
     * Paid (Stripe-metered) documents for a team in a period: {@code SUM(payg_units −
     * free_units_consumed − bundle_units_consumed)} over CHARGED rows. This is exactly what was
     * reported to Stripe in the window, so the wallet's "estimated bill so far" is the metered
     * total × rate. REFUNDED rows are excluded.
     */
    @Query(
            "SELECT COALESCE(SUM(s.paygUnits - s.freeUnitsConsumed - s.bundleUnitsConsumed), 0) FROM PaygShadowCharge s"
                    + " WHERE s.teamId = :teamId"
                    + " AND s.enterpriseCovered = false"
                    + " AND s.status = stirling.software.saas.payg.model.ShadowChargeStatus.CHARGED"
                    + " AND s.occurredAt >= :from AND s.occurredAt < :to")
    long sumPaidUnits(
            @Param("teamId") Long teamId,
            @Param("from") LocalDateTime from,
            @Param("to") LocalDateTime to);
}
