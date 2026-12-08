package stirling.software.saas.payg.repository;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDateTime;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.persistence.EntityManager;

import stirling.software.saas.payg.model.BillingCategory;
import stirling.software.saas.payg.model.LedgerBucket;
import stirling.software.saas.payg.model.LedgerEntryType;
import stirling.software.saas.payg.model.ReferenceType;
import stirling.software.saas.payg.wallet.WalletLedgerEntry;
import stirling.software.saas.test.TestJpa;

class EnterpriseUsageDbTest {
    private TestJpa jpa;
    private WalletLedgerRepository ledger;
    private EntityManager em;

    @BeforeEach
    void boot() {
        jpa = TestJpa.boot(WalletLedgerEntry.class.getPackageName());
        ledger = jpa.repository(WalletLedgerRepository.class);
        em = jpa.em();
        jpa.begin();
    }

    @AfterEach
    void close() {
        jpa.close();
    }

    @Test
    void agreementCountsIncludedDocumentsAndExcludesRefundsOtherTeamsAndOtherPeriods() {
        LocalDateTime start = LocalDateTime.of(2026, 1, 1, 0, 0);
        entry(7L, "ok", LedgerEntryType.DEBIT, 12, start);
        entry(7L, "failed", LedgerEntryType.DEBIT, 5, start);
        entry(7L, "failed", LedgerEntryType.REFUND, 0, start.plusDays(1));
        entry(8L, "other-team", LedgerEntryType.DEBIT, 100, start);
        entry(7L, "previous", LedgerEntryType.DEBIT, 100, start.minusSeconds(1));
        entry(7L, "next", LedgerEntryType.DEBIT, 100, start.plusYears(1));
        em.flush();
        assertThat(ledger.sumEnterprisePdfs(7L, start, start.plusYears(1))).isEqualTo(12);
    }

    private void entry(Long teamId, String job, LedgerEntryType type, int docs, LocalDateTime at) {
        var entry = new WalletLedgerEntry();
        entry.setTeamId(teamId);
        entry.setReferenceId(job);
        entry.setReferenceType(ReferenceType.JOB);
        entry.setEntryType(type);
        entry.setBucket(LedgerBucket.CYCLE);
        entry.setAmountUnits(0);
        entry.setDocCount(docs);
        entry.setBillingCategory(BillingCategory.API);
        ledger.saveAndFlush(entry);
        em.createQuery("UPDATE WalletLedgerEntry e SET e.occurredAt=:at WHERE e.id=:id")
                .setParameter("at", at)
                .setParameter("id", entry.getId())
                .executeUpdate();
    }
}
