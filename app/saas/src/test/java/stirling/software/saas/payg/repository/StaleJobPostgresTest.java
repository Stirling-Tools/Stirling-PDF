package stirling.software.saas.payg.repository;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.FilterType;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import stirling.software.proprietary.model.Team;
import stirling.software.saas.payg.job.JobService;
import stirling.software.saas.payg.job.JobService.ClosedJobs;
import stirling.software.saas.payg.job.ProcessingJob;
import stirling.software.saas.payg.lineage.HashLineageDetector;
import stirling.software.saas.payg.meter.PaygMeterEventLog;
import stirling.software.saas.payg.model.JobStatus;
import stirling.software.saas.payg.policy.PaygTeamExtensions;
import stirling.software.saas.payg.shadow.PaygShadowCharge;

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Testcontainers(disabledWithoutDocker = true)
class StaleJobPostgresTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES =
            new PostgreSQLContainer<>("postgres:16-alpine")
                    .withUrlParam("currentSchema", "stirling_pdf");

    private static final LocalDateTime NOW = LocalDateTime.now();

    @Autowired private ProcessingJobRepository jobs;
    @Autowired private PaygShadowChargeRepository charges;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactions;

    private JobService service;
    private TransactionTemplate transaction;

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "create");
        // As in application-saas.properties, so the native query finds its table
        registry.add("spring.jpa.properties.hibernate.default_schema", () -> "stirling_pdf");
        registry.add("spring.jpa.properties.hibernate.hbm2ddl.create_namespaces", () -> "true");
    }

    @BeforeEach
    void setUp() {
        jdbc.execute(
                "INSERT INTO teams (team_id, name) VALUES (1, 'subscribed'), (2, 'free')"
                        + " ON CONFLICT DO NOTHING");
        jdbc.execute(
                "INSERT INTO payg_team_extensions (team_id, payg_subscription_id,"
                        + " free_units_remaining, version, created_at, updated_at) VALUES"
                        + " (1, 'sub_1', 0, 0, now(), now()), (2, NULL, 0, 0, now(), now())"
                        + " ON CONFLICT DO NOTHING");
        service =
                new JobService(
                        mock(HashLineageDetector.class),
                        jobs,
                        mock(ProcessingJobStepRepository.class),
                        charges,
                        Duration.ofMinutes(5));
        transaction = new TransactionTemplate(transactions);
    }

    @Test
    void closesIdleJobsAndReturnsOnlyUnsentOnesOfSubscribedTeams() {
        UUID busy = job(1, 4);
        UUID unsent = job(1, 6);
        UUID sent = job(1, 6);
        UUID failed = job(1, 6);
        UUID free = job(2, 6);
        event(sent, NOW);
        event(failed, null);

        ClosedJobs closed = closeStale(10);

        assertThat(closed.count()).isEqualTo(4);
        assertThat(closed.unmetered()).containsExactlyInAnyOrder(unsent, failed);
        assertThat(jobs.findById(free).orElseThrow().getStatus()).isEqualTo(JobStatus.CLOSED);
        assertThat(jobs.findById(busy).orElseThrow().getStatus()).isEqualTo(JobStatus.OPEN);
    }

    @Test
    void jobsAnotherServerIsClosingAreSkippedWithoutWaiting() {
        for (int i = 0; i < 3; i++) {
            job(1, 6);
        }

        transaction.executeWithoutResult(
                tx -> {
                    assertThat(service.closeStale(2).count()).isEqualTo(2);
                    assertThat(CompletableFuture.supplyAsync(() -> closeStale(10)))
                            .succeedsWithin(Duration.ofSeconds(10))
                            .extracting(ClosedJobs::count)
                            .isEqualTo(1);
                });
    }

    private ClosedJobs closeStale(int limit) {
        return transaction.execute(tx -> service.closeStale(limit));
    }

    private UUID job(long team, int idleMinutes) {
        UUID id = UUID.randomUUID();
        LocalDateTime lastStep = NOW.minusMinutes(idleMinutes);
        jdbc.update(
                "INSERT INTO processing_job (job_id, owner_user_id, process_type, source, doc_units,"
                        + " doc_count, step_count, started_at, last_step_at, policy_id, status)"
                        + " VALUES (?, 1, 'SINGLE_TOOL', 'API', 1, 1, 1, ?, ?, 1, 'OPEN')",
                id,
                lastStep,
                lastStep);
        jdbc.update(
                "INSERT INTO payg_shadow_charge (team_id, job_id, policy_id, payg_units,"
                        + " free_units_consumed, legacy_credits_charged, diff_pct, status,"
                        + " occurred_at) VALUES (?, ?, 1, 1, 0, 0, 0, 'CHARGED', ?)",
                team,
                id,
                lastStep);
        return id;
    }

    private void event(UUID job, LocalDateTime posted) {
        jdbc.update(
                "INSERT INTO payg_meter_event_log (team_id, job_id, idempotency_key, units,"
                        + " occurred_at, posted_to_stripe_at) VALUES (1, ?, ?, 1, ?, ?)",
                job,
                "process:" + job + ":close",
                NOW,
                posted);
    }

    @SpringBootConfiguration
    @EntityScan(
            basePackageClasses = {
                ProcessingJob.class,
                PaygShadowCharge.class,
                PaygTeamExtensions.class,
                PaygMeterEventLog.class,
                Team.class
            },
            basePackages = "stirling.software.proprietary")
    @EnableJpaRepositories(
            basePackageClasses = ProcessingJobRepository.class,
            includeFilters =
                    @ComponentScan.Filter(
                            type = FilterType.ASSIGNABLE_TYPE,
                            classes = {
                                ProcessingJobRepository.class,
                                PaygShadowChargeRepository.class
                            }))
    static class TestApp {}
}
