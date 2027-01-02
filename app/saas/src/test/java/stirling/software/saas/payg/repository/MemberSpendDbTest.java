package stirling.software.saas.payg.repository;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import java.time.LocalDateTime;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.FilterType;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;

import stirling.software.saas.payg.model.BillingCategory;
import stirling.software.saas.payg.model.LedgerBucket;
import stirling.software.saas.payg.model.LedgerEntryType;
import stirling.software.saas.payg.model.ReferenceType;
import stirling.software.saas.payg.wallet.WalletLedgerEntry;

@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@DataJpaTest(
        properties = {
            "spring.datasource.url=jdbc:h2:mem:memberSpend;MODE=PostgreSQL;DB_CLOSE_DELAY=-1",
            "spring.jpa.hibernate.ddl-auto=create-drop"
        })
class MemberSpendDbTest {
    @Autowired private WalletLedgerRepository ledger;
    @PersistenceContext private EntityManager em;

    @Test
    void sumsEachMembersDebitsInsideTheWindowForOneTeam() {
        LocalDateTime start = LocalDateTime.of(2026, 1, 1, 0, 0);
        LocalDateTime end = start.plusMonths(1);
        entry(7L, 1L, LedgerEntryType.DEBIT, -5, start);
        entry(7L, 1L, LedgerEntryType.DEBIT, -7, end.minusSeconds(1));
        entry(7L, 2L, LedgerEntryType.DEBIT, -3, start);
        entry(7L, 1L, LedgerEntryType.REFUND, 5, start);
        entry(7L, 1L, LedgerEntryType.DEBIT, -100, start.minusSeconds(1));
        entry(7L, 1L, LedgerEntryType.DEBIT, -100, end);
        entry(7L, null, LedgerEntryType.DEBIT, -100, start);
        entry(8L, 1L, LedgerEntryType.DEBIT, -100, start);

        assertThat(ledger.sumPeriodAmountByMember(7L, LedgerEntryType.DEBIT, start, end))
                .extracting(row -> row[0], row -> ((Number) row[1]).longValue())
                .containsExactlyInAnyOrder(tuple(1L, -12L), tuple(2L, -3L));
    }

    private void entry(
            Long teamId, Long userId, LedgerEntryType type, int units, LocalDateTime at) {
        var entry = new WalletLedgerEntry();
        entry.setTeamId(teamId);
        entry.setActorUserId(userId);
        entry.setReferenceId(UUID.randomUUID().toString());
        entry.setReferenceType(ReferenceType.JOB);
        entry.setEntryType(type);
        entry.setBucket(LedgerBucket.CYCLE);
        entry.setAmountUnits(units);
        entry.setDocCount(1);
        entry.setBillingCategory(BillingCategory.API);
        ledger.saveAndFlush(entry);
        em.createQuery("UPDATE WalletLedgerEntry e SET e.occurredAt=:at WHERE e.id=:id")
                .setParameter("at", at)
                .setParameter("id", entry.getId())
                .executeUpdate();
    }

    @SpringBootConfiguration
    @EntityScan(basePackageClasses = WalletLedgerEntry.class)
    @EnableJpaRepositories(
            basePackageClasses = WalletLedgerRepository.class,
            includeFilters =
                    @ComponentScan.Filter(
                            type = FilterType.ASSIGNABLE_TYPE,
                            classes = WalletLedgerRepository.class))
    static class TestApp {}
}
