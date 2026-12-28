package stirling.software.saas.payg.charge;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.junit.jupiter.api.BeforeEach;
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
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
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
import stirling.software.saas.payg.policy.PaygTeamExtensions;
import stirling.software.saas.payg.policy.PolicyChangedEvent;
import stirling.software.saas.payg.policy.PricingPolicy;
import stirling.software.saas.payg.policy.PricingPolicyService;
import stirling.software.saas.payg.repository.PaygTeamExtensionsRepository;
import stirling.software.saas.payg.repository.PricingPolicyRepository;
import stirling.software.saas.payg.stripe.StripeSubscriptionDao;
import stirling.software.saas.procurement.service.EnterpriseEntitlementService;

/** Charges one team from many threads against real Postgres: every unit counted exactly once. */
@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@ActiveProfiles("saas")
@DataJpaTest(
        properties = {
            "spring.jpa.hibernate.ddl-auto=create",
            "spring.jpa.properties.hibernate.hbm2ddl.schema_filter_provider=org.hibernate.tool.schema.internal.DefaultSchemaFilterProvider",
            "spring.datasource.hikari.maximum-pool-size=5"
        })
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class JobChargeConcurrencyPostgresTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final long GRANT = 1000;
    private static final int CALLS = 200;
    private static final LocalDateTime TERM = YearMonth.now(ZoneOffset.UTC).atDay(1).atStartOfDay();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add(
                "spring.datasource.url",
                () -> POSTGRES.getJdbcUrl() + "&currentSchema=stirling_pdf,public");
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @MockitoBean private PaygMeterReportingService meter;
    @MockitoBean private StripeSubscriptionDao stripe;
    @MockitoBean private TempFileManager tempFiles;

    @Autowired JobChargeService charges;
    @Autowired PricingPolicyService policies;
    @Autowired JdbcTemplate jdbc;
    @Autowired private PricingPolicyRepository policyRepository;
    @Autowired private PaygTeamExtensionsRepository extensions;
    @Autowired private TeamRepository teams;
    @Autowired private PlatformTransactionManager transactionManager;

    @TempDir Path dir;
    TransactionTemplate tx;
    Long team;

    @BeforeEach
    void setUp() {
        tx = new TransactionTemplate(transactionManager);
        if (policyRepository.findFirstByIsDefaultTrue().isEmpty()) {
            PricingPolicy policy = new PricingPolicy();
            policy.setVersion("test");
            policy.setEffectiveFrom(TERM);
            policy.setDocPagesPerUnit(1000);
            policy.setDocBytesPerUnit(1_000_000L);
            policy.setFreeTierUnits(GRANT);
            policy.setIsDefault(true);
            policyRepository.save(policy);
        }
        team = tx.execute(status -> newTeam());
        setCredits(GRANT, TERM);
    }

    @Test
    void everyCallIsChargedOnceWhenThePolicyIsReloadedMidway() throws Exception {
        List<Future<ChargeOutcome>> calls =
                together(
                        CALLS,
                        () -> {
                            policies.onPolicyChanged(new PolicyChangedEvent(this, "test"));
                            return charge();
                        });

        assertThat(calls).allSatisfy(call -> assertThat(call.state()).isEqualTo(SUCCESS));
        assertThat(remaining()).isEqualTo(GRANT - CALLS);
        assertThat(shadow("free_units_consumed")).isEqualTo(CALLS);
        assertThat(spent()).isEqualTo(CALLS);
    }

    @Test
    void creditsThenPrepaidThenMeteredAreSplitExactly() throws Exception {
        setCredits(50, TERM);
        prepaid(70);

        List<Future<ChargeOutcome>> calls = together(CALLS, this::charge);

        assertThat(calls).allSatisfy(call -> assertThat(call.state()).isEqualTo(SUCCESS));
        assertThat(remaining()).isZero();
        assertThat(prepaidLeft()).isZero();
        assertThat(shadow("free_units_consumed")).isEqualTo(50);
        assertThat(shadow("bundle_units_consumed")).isEqualTo(70);
        assertThat(shadow("payg_units")).isEqualTo(CALLS);
        assertThat(spent()).isEqualTo(CALLS - 70);
    }

    @Test
    void firstChargesOfANewTermResetTheCreditsOnce() throws Exception {
        setCredits(3, TERM.minusMonths(2));

        List<Future<ChargeOutcome>> calls = together(CALLS, this::charge);

        assertThat(calls).allSatisfy(call -> assertThat(call.state()).isEqualTo(SUCCESS));
        assertThat(remaining()).isEqualTo(GRANT - CALLS);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM stirling_pdf.payg_shadow_charge WHERE team_id=?"
                                        + " AND included_period_start=?",
                                Integer.class,
                                team,
                                TERM))
                .isEqualTo(CALLS);
    }

    @Test
    void refundsDuringChargesReturnExactlyWhatWasDrawn() throws Exception {
        List<Future<Object>> calls =
                together(
                        CALLS,
                        () -> {
                            ChargeOutcome outcome = charge();
                            policies.onPolicyChanged(new PolicyChangedEvent(this, "test"));
                            charges.markFirstStepFailed(outcome.processId(), "test");
                            return outcome;
                        });

        assertThat(calls).allSatisfy(call -> assertThat(call.state()).isEqualTo(SUCCESS));
        assertThat(remaining()).isEqualTo(GRANT);
        assertThat(spent()).isZero();
    }

    @Test
    void severalChargesInOneTransactionAllCount() {
        setCredits(5, TERM.minusMonths(2));
        prepaid(10);

        tx.executeWithoutResult(
                status -> {
                    charges.chargeStandalone(context(), 990);
                    charges.chargeStandalone(context(), 4);
                    charges.chargeStandalone(context(), 9);
                    charges.chargeStandalone(context(), 8);
                });

        assertThat(remaining()).isZero();
        assertThat(prepaidLeft()).isZero();
        assertThat(shadow("free_units_consumed")).isEqualTo(GRANT);
        assertThat(shadow("bundle_units_consumed")).isEqualTo(10);
        assertThat(spent()).isEqualTo(1001);
    }

    @Test
    void aChargeInsideALargerTransactionLeavesTheNewBalanceToRead() {
        setCredits(4, TERM);

        Long seen =
                tx.execute(
                        status -> {
                            charges.chargeStandalone(context(), 4);
                            return extensions.findById(team).orElseThrow().getFreeUnitsRemaining();
                        });

        assertThat(seen).isZero();
    }

    @Test
    void aLargerTransactionLocksTheTeamBeforeItsPrepaidCredits() {
        setCredits(0, TERM);
        prepaid(10);

        tx.executeWithoutResult(
                status -> {
                    charges.chargeStandalone(context(), 1);
                    // A refund takes the team first too. In any other order the two can deadlock.
                    assertThatThrownBy(
                                    () ->
                                            otherConnection()
                                                    .execute(
                                                            "SELECT 1 FROM stirling_pdf.payg_team_extensions"
                                                                    + " WHERE team_id="
                                                                    + team
                                                                    + " FOR UPDATE NOWAIT"))
                            .hasMessageContaining("could not obtain lock");
                });
    }

    private static JdbcTemplate otherConnection() {
        return new JdbcTemplate(
                new DriverManagerDataSource(
                        POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
    }

    static final Future.State SUCCESS = Future.State.SUCCESS;

    static <T> List<Future<T>> together(int count, Callable<T> work) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        List<Future<T>> calls = new ArrayList<>();
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < count; i++) {
                calls.add(
                        threads.submit(
                                () -> {
                                    start.await();
                                    return work.call();
                                }));
            }
            start.countDown();
        }
        return calls;
    }

    ChargeOutcome charge() throws Exception {
        byte[] content = UUID.randomUUID().toString().getBytes(StandardCharsets.UTF_8);
        Path file = Files.write(dir.resolve(UUID.randomUUID().toString()), content);
        return charges.openProcess(
                context(),
                List.of(
                        new JobInput(
                                new MockMultipartFile("file", "a.txt", "text/plain", content),
                                file)));
    }

    private ChargeContext context() {
        return new ChargeContext(
                1L, team, JobSource.API, ProcessType.SINGLE_TOOL, BillingCategory.API);
    }

    private Long newTeam() {
        Team created = new Team();
        created.setName("charge-" + UUID.randomUUID());
        created = teams.saveAndFlush(created);
        extensions.saveAndFlush(new PaygTeamExtensions(created));
        return created.getId();
    }

    void setCredits(long remaining, LocalDateTime start) {
        jdbc.update(
                "UPDATE stirling_pdf.payg_team_extensions SET free_units_remaining=?,"
                        + " free_units_granted=?, free_units_period_start=?, free_units_period_end=?"
                        + " WHERE team_id=?",
                remaining,
                GRANT,
                start,
                start.plusMonths(1),
                team);
    }

    private void prepaid(long units) {
        jdbc.update(
                "INSERT INTO stirling_pdf.payg_prepaid_bundle(team_id, units_total, units_remaining,"
                        + " purchased_at, expires_at, created_at) VALUES (?,?,?,now(),"
                        + " now() + interval '1 year', now())",
                team,
                units,
                units);
    }

    private long prepaidLeft() {
        return jdbc.queryForObject(
                "SELECT sum(units_remaining) FROM stirling_pdf.payg_prepaid_bundle WHERE team_id=?",
                Long.class,
                team);
    }

    long remaining() {
        return jdbc.queryForObject(
                "SELECT free_units_remaining FROM stirling_pdf.payg_team_extensions WHERE team_id=?",
                Long.class,
                team);
    }

    private long shadow(String column) {
        return jdbc.queryForObject(
                "SELECT sum(" + column + ") FROM stirling_pdf.payg_shadow_charge WHERE team_id=?",
                Long.class,
                team);
    }

    private long spent() {
        return -jdbc.queryForObject(
                "SELECT sum(amount_units) FROM stirling_pdf.wallet_ledger WHERE team_id=?",
                Long.class,
                team);
    }

    @SpringBootConfiguration
    @AutoConfigurationPackage
    @EntityScan(
            basePackages = {
                "stirling.software.saas",
                "stirling.software.proprietary.security.model",
                "stirling.software.proprietary.model"
            })
    @EnableJpaRepositories(
            basePackages = {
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
