package stirling.software.saas.payg.charge;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.AutoConfigurationPackage;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.context.annotation.Import;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import stirling.software.common.util.TempFileManager;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.saas.payg.billing.TeamBillingService;
import stirling.software.saas.payg.bundle.PrepaidBundleService;
import stirling.software.saas.payg.docs.DefaultDocumentClassifier;
import stirling.software.saas.payg.job.JobService;
import stirling.software.saas.payg.lineage.ByteHashSignatureExtractor;
import stirling.software.saas.payg.lineage.DefaultHashLineageDetector;
import stirling.software.saas.payg.lineage.JpaJobLineageStore;
import stirling.software.saas.payg.meter.PaygMeterReportingService;
import stirling.software.saas.payg.model.BillingCategory;
import stirling.software.saas.payg.model.JobSource;
import stirling.software.saas.payg.model.ProcessType;
import stirling.software.saas.payg.policy.PolicyChangedEvent;
import stirling.software.saas.payg.policy.PricingPolicy;
import stirling.software.saas.payg.policy.PricingPolicyService;
import stirling.software.saas.payg.repository.PricingPolicyRepository;
import stirling.software.saas.payg.stripe.StripeSubscriptionDao;
import stirling.software.saas.procurement.service.EnterpriseEntitlementService;

@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@ActiveProfiles("saas")
@DataJpaTest(
        properties = {
            "spring.jpa.hibernate.ddl-auto=create",
            "spring.jpa.properties.hibernate.hbm2ddl.schema_filter_provider=org.hibernate.tool.schema.internal.DefaultSchemaFilterProvider"
        })
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class JobChargeConcurrencyPostgresTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES =
            new PostgreSQLContainer<>("postgres:16-alpine")
                    .withUrlParam("currentSchema", "stirling_pdf,public");

    private static final int CALLS = 200;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @MockitoBean private PaygMeterReportingService meter;
    @MockitoBean private StripeSubscriptionDao stripe;
    @MockitoBean private TempFileManager tempFiles;

    @Autowired private JobChargeService charges;
    @Autowired private PricingPolicyService policies;
    @Autowired private PricingPolicyRepository policyRepository;
    @Autowired private TeamRepository teams;
    @Autowired private JdbcTemplate jdbc;

    @TempDir private Path dir;

    @Test
    void creditsThenPrepaidThenMeteredAreSplitExactlyWhileThePolicyReloads() throws Exception {
        savePolicy(50);
        Long team = saveTeam(70);
        Callable<ChargeOutcome> call =
                () -> {
                    policies.onPolicyChanged(new PolicyChangedEvent(this, "test"));
                    return charge(team);
                };

        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            for (var charge : threads.invokeAll(Collections.nCopies(CALLS, call))) {
                charge.get();
            }
        }

        assertThat(sum("free_units_remaining", "payg_team_extensions")).isZero();
        assertThat(sum("units_remaining", "payg_prepaid_bundle")).isZero();
        assertThat(sum("free_units_consumed", "payg_shadow_charge")).isEqualTo(50);
        assertThat(sum("bundle_units_consumed", "payg_shadow_charge")).isEqualTo(70);
        assertThat(sum("payg_units", "payg_shadow_charge")).isEqualTo(CALLS);
        assertThat(sum("amount_units", "wallet_ledger")).isEqualTo(70 - CALLS);
    }

    private ChargeOutcome charge(Long team) throws Exception {
        byte[] content = UUID.randomUUID().toString().getBytes();
        Path file = Files.write(dir.resolve(UUID.randomUUID().toString()), content);
        return charges.openProcess(
                new ChargeContext(
                        1L, team, JobSource.API, ProcessType.SINGLE_TOOL, BillingCategory.API),
                List.of(
                        new JobInput(
                                new MockMultipartFile("file", "a.txt", "text/plain", content),
                                file)));
    }

    private void savePolicy(long freeUnits) {
        PricingPolicy policy = new PricingPolicy();
        policy.setVersion("test");
        policy.setEffectiveFrom(LocalDateTime.now());
        policy.setDocPagesPerUnit(1000);
        policy.setDocBytesPerUnit(1_000_000L);
        policy.setFreeTierUnits(freeUnits);
        policy.setIsDefault(true);
        policyRepository.save(policy);
    }

    private Long saveTeam(int prepaidUnits) {
        Team team = new Team();
        team.setName("test");
        Long id = teams.save(team).getId();
        LocalDateTime month = YearMonth.now(ZoneOffset.UTC).atDay(1).atStartOfDay();
        jdbc.update(
                "INSERT INTO payg_team_extensions(team_id, free_units_remaining, free_units_granted,"
                        + " free_units_period_start, free_units_period_end, version, created_at,"
                        + " updated_at) VALUES (?, 50, 50, ?, ?, 0, now(), now())",
                id,
                month,
                month.plusMonths(1));
        jdbc.update(
                "INSERT INTO payg_prepaid_bundle(team_id, units_total, units_remaining, purchased_at,"
                        + " expires_at, created_at) VALUES (?, ?, ?, now(), now() + interval '1 year',"
                        + " now())",
                id,
                prepaidUnits,
                prepaidUnits);
        return id;
    }

    private long sum(String column, String table) {
        return jdbc.queryForObject("SELECT sum(" + column + ") FROM " + table, Long.class);
    }

    @SpringBootConfiguration
    @AutoConfigurationPackage
    @EntityScan({
        "stirling.software.saas",
        "stirling.software.proprietary.security.model",
        "stirling.software.proprietary.model"
    })
    @EnableJpaRepositories({
        "stirling.software.saas",
        "stirling.software.proprietary.security.database.repository",
        "stirling.software.proprietary.security.repository"
    })
    @Import({
        JobChargeService.class,
        JobService.class,
        DefaultHashLineageDetector.class,
        ByteHashSignatureExtractor.class,
        JpaJobLineageStore.class,
        PricingPolicyService.class,
        DefaultDocumentClassifier.class,
        PrepaidBundleService.class,
        TeamBillingService.class,
        EnterpriseEntitlementService.class
    })
    static class TestApp {}
}
