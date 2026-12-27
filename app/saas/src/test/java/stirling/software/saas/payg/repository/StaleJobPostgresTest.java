package stirling.software.saas.payg.repository;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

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
import stirling.software.saas.payg.job.ProcessingJob;
import stirling.software.saas.payg.meter.PaygMeterEventLog;
import stirling.software.saas.payg.policy.PaygTeamExtensions;
import stirling.software.saas.payg.shadow.PaygShadowCharge;

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Testcontainers(disabledWithoutDocker = true)
class StaleJobPostgresTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final LocalDateTime NOW = LocalDateTime.of(2026, 12, 27, 12, 0);

    @Autowired private ProcessingJobRepository jobs;
    @Autowired private PaygShadowChargeRepository charges;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactions;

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
    void empty() {
        jdbc.execute(
                "TRUNCATE stirling_pdf.processing_job, stirling_pdf.payg_shadow_charge CASCADE");
    }

    private UUID job(String status, LocalDateTime lastStep) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO stirling_pdf.processing_job (job_id, owner_user_id, process_type, source,"
                        + " doc_units, doc_count, step_count, started_at, last_step_at, policy_id,"
                        + " status) VALUES (?, 1, 'SINGLE_TOOL', 'API', 1, 1, 1, ?, ?, 1, ?)",
                id,
                lastStep,
                lastStep,
                status);
        return id;
    }

    private List<UUID> close(int limit) {
        return new TransactionTemplate(transactions)
                .execute(tx -> jobs.closeStale(NOW.minusMinutes(5), NOW, limit));
    }

    @Test
    void onlyIdleOpenJobsAreClosed() {
        UUID idle = job("OPEN", NOW.minusMinutes(6));
        UUID busy = job("OPEN", NOW.minusMinutes(4));
        job("CLOSED", NOW.minusMinutes(60));

        assertThat(close(10)).containsExactly(idle);

        ProcessingJob closed = jobs.findById(idle).orElseThrow();
        assertThat(closed.getStatus().name()).isEqualTo("CLOSED");
        assertThat(closed.getClosedAt()).isEqualTo(NOW);
        assertThat(jobs.findById(busy).orElseThrow().getStatus().name()).isEqualTo("OPEN");
        assertThat(close(10)).isEmpty();
    }

    @Test
    void aBatchIsNoLargerThanAsked() {
        for (int i = 0; i < 5; i++) job("OPEN", NOW.minusHours(1));

        assertThat(close(3)).hasSize(3);
        assertThat(close(3)).hasSize(2);
    }

    @Test
    void aJobAnotherServerIsClosingIsSkippedWithoutWaiting() {
        UUID taken = job("OPEN", NOW.minusHours(1));
        new TransactionTemplate(transactions)
                .executeWithoutResult(
                        tx -> {
                            assertThat(jobs.closeStale(NOW, NOW, 10)).containsExactly(taken);
                            assertThat(onAnotherConnection(() -> close(10))).isEmpty();
                        });
    }

    @Test
    void serversClosingAtOnceNeverCloseTheSameJobTwice() throws Exception {
        for (int i = 0; i < 1000; i++) job("OPEN", NOW.minusHours(1));

        List<UUID> all = new ArrayList<>();
        try (var pool = Executors.newFixedThreadPool(6)) {
            List<Future<List<UUID>>> servers = new ArrayList<>();
            for (int i = 0; i < 6; i++) {
                servers.add(
                        pool.submit(
                                () -> {
                                    List<UUID> mine = new ArrayList<>();
                                    for (List<UUID> batch; !(batch = close(20)).isEmpty(); )
                                        mine.addAll(batch);
                                    return mine;
                                }));
            }
            for (var server : servers) all.addAll(server.get());
        }

        assertThat(all).hasSize(1000);
        assertThat(new HashSet<>(all)).hasSize(1000);
    }

    @Test
    void onlyUnsentJobsOfSubscribedTeamsAreLeftToMeter() {
        team(1, "sub_1");
        team(2, null);
        UUID unsent = charge(1);
        UUID sent = charge(1);
        UUID failed = charge(1);
        UUID free = charge(2);
        event(sent, NOW);
        event(failed, null);

        assertThat(charges.findUnmeteredJobIds(List.of(unsent, sent, failed, free)))
                .containsExactlyInAnyOrder(unsent, failed);
    }

    private void team(long id, String subscription) {
        jdbc.update(
                "INSERT INTO stirling_pdf.teams (team_id, name) VALUES (?, ?)", id, "team " + id);
        jdbc.update(
                "INSERT INTO stirling_pdf.payg_team_extensions (team_id, payg_subscription_id,"
                        + " free_units_remaining, version, created_at, updated_at) VALUES (?, ?, 0, 0, now(), now())",
                id,
                subscription);
    }

    private UUID charge(long team) {
        UUID job = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO stirling_pdf.payg_shadow_charge (team_id, job_id, policy_id, payg_units,"
                        + " free_units_consumed, legacy_credits_charged, diff_pct, status,"
                        + " occurred_at) VALUES (?, ?, 1, 1, 0, 0, 0, 'CHARGED', ?)",
                team,
                job,
                NOW);
        return job;
    }

    private void event(UUID job, LocalDateTime posted) {
        jdbc.update(
                "INSERT INTO stirling_pdf.payg_meter_event_log (team_id, job_id, idempotency_key,"
                        + " units, occurred_at, posted_to_stripe_at) VALUES (1, ?, ?, 1, ?, ?)",
                job,
                "process:" + job + ":close",
                NOW,
                posted);
    }

    private static <T> T onAnotherConnection(Callable<T> work) {
        try (var other = Executors.newSingleThreadExecutor()) {
            return other.submit(work).get();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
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
