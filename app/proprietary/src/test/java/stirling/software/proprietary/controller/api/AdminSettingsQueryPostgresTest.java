package stirling.software.proprietary.controller.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import jakarta.inject.Inject;
import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.PersistenceContext;

import stirling.software.common.security.Authentication;
import stirling.software.proprietary.access.repository.ResourceGrantRepository;
import stirling.software.proprietary.controller.api.AdminSettingsPerfHarness.Measure;
import stirling.software.proprietary.security.database.repository.SessionRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.testsupport.jpa.JpaProperties;
import stirling.software.proprietary.testsupport.jpa.JpaTest;

/** Admin-roster queries + index DDL on real Postgres (skipped without Docker). */
@JpaTest
@Testcontainers(disabledWithoutDocker = true)
class AdminSettingsQueryPostgresTest {

    @Container
    static PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    @JpaProperties
    static java.util.Map<String, String> datasource() {
        java.util.Map<String, String> props = new java.util.LinkedHashMap<>();
        props.put("spring.datasource.url", String.valueOf(POSTGRES.getJdbcUrl()));
        props.put("spring.datasource.username", String.valueOf(POSTGRES.getUsername()));
        props.put("spring.datasource.password", String.valueOf(POSTGRES.getPassword()));
        props.put("spring.datasource.driver-class-name", String.valueOf("org.postgresql.Driver"));
        props.put("spring.jpa.hibernate.ddl-auto", String.valueOf("create-drop"));
        props.put(
                "spring.jpa.properties.hibernate.default_batch_fetch_size", String.valueOf("100"));
        return props;
    }

    @Inject private UserRepository userRepository;
    @Inject private SessionRepository sessionRepository;
    @Inject private TeamRepository teamRepository;
    @Inject private TeamMembershipRepository teamMembershipRepository;
    @Inject private ResourceGrantRepository resourceGrantRepository;
    @Inject private EntityManagerFactory emf;

    @PersistenceContext private EntityManager em;

    private AdminSettingsPerfHarness harness() {
        return new AdminSettingsPerfHarness(
                userRepository,
                sessionRepository,
                teamRepository,
                teamMembershipRepository,
                resourceGrantRepository,
                em,
                emf);
    }

    @Test
    void newRosterQueriesRunOnPostgresWithConstantScaling() {
        AdminSettingsPerfHarness harness = harness();
        ProprietaryUIDataController controller = harness.buildController();
        Authentication admin = harness.adminAuth();

        Measure small = harness.seedAndMeasure(controller, admin, 100);
        Measure large = harness.seedAndMeasure(controller, admin, 400);

        System.out.printf(
                "%n[admin-settings postgres] N=%d -> %d statements, %d updates, %d ms%n",
                small.users(), small.statements(), small.updates(), small.millis());
        System.out.printf(
                "[admin-settings postgres] N=%d -> %d statements, %d updates, %d ms%n",
                large.users(), large.statements(), large.updates(), large.millis());

        assertEquals(400, large.users(), "roster returns every seeded user on Postgres");
        assertTrue(
                large.statements() - small.statements() <= 40,
                "roster must not scale per-user on Postgres (delta="
                        + (large.statements() - small.statements())
                        + ")");
        assertEquals(0, large.updates(), "no writes during the GET on Postgres");
    }
}
