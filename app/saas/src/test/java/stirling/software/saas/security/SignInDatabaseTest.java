package stirling.software.saas.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.time.LocalDateTime;
import java.util.UUID;

import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.context.annotation.Import;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.core.JdbcTemplate;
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

import jakarta.persistence.EntityManagerFactory;

import stirling.software.common.model.enumeration.TeamRole;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.model.TeamMembership;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamMembershipRepository;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.saas.model.SupabaseUser;
import stirling.software.saas.repository.SupabaseUserRepository;

/** The one-statement sign-in and the clearing of remembered sign-ins, on real Postgres. */
@Testcontainers(disabledWithoutDocker = true)
@DataJpaTest(
        properties = {
            "spring.jpa.show-sql=false",
            "spring.jpa.hibernate.ddl-auto=create",
            "spring.jpa.properties.hibernate.hbm2ddl.create_namespaces=true",
            "spring.jpa.properties.hibernate.hbm2ddl.schema_filter_provider=org.hibernate.tool.schema.internal.DefaultSchemaFilterProvider",
            "spring.jpa.properties.hibernate.generate_statistics=true"
        })
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@ActiveProfiles("saas")
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class SignInDatabaseTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    @SpringBootConfiguration
    @EntityScan(basePackageClasses = {User.class, Team.class, SupabaseUser.class})
    @EnableJpaRepositories(
            basePackageClasses = {
                UserRepository.class,
                TeamRepository.class,
                SupabaseUserRepository.class
            })
    @Import(SignInCacheEviction.class)
    static class Config {}

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
        registry.add("cluster.enabled", () -> "true");
        registry.add("cluster.backplane", () -> "valkey");
    }

    @MockitoBean SignInCache cache;
    @Autowired SupabaseUserRepository supabaseUsers;
    @Autowired UserRepository users;
    @Autowired TeamRepository teams;
    @Autowired TeamMembershipRepository memberships;
    @Autowired JdbcTemplate jdbc;
    @Autowired EntityManagerFactory entityManagerFactory;
    @Autowired PlatformTransactionManager transactionManager;

    private final UUID authId = UUID.randomUUID();
    private User user;
    private Team team;

    @BeforeEach
    void setUp() {
        jdbc.execute(
                "CREATE TABLE IF NOT EXISTS stirling_pdf.company_sso_connections"
                        + " (id UUID PRIMARY KEY, team_id BIGINT, provider_id UUID, required BOOLEAN)");
        jdbc.execute(
                "CREATE TABLE IF NOT EXISTS stirling_pdf.company_sso_bindings"
                        + " (auth_id UUID, user_id BIGINT)");
        jdbc.execute(
                "TRUNCATE stirling_pdf.company_sso_connections, stirling_pdf.company_sso_bindings");
        jdbc.update("INSERT INTO auth.users (id, email) VALUES (?, ?)", authId, authId + "@x");
        team = team("First");
        user = new User();
        user.setUsername(authId + "@x");
        user.setTeam(team);
        user.setSupabaseId(authId);
        new Authority("ROLE_USER", user);
        user = users.saveAndFlush(user);
        // The app's own mapping never writes this column
        jdbc.update(
                "UPDATE stirling_pdf.users SET supabase_auth_id = ? WHERE user_id = ?",
                authId,
                user.getId());
        join(team);
        clearInvocations(cache);
    }

    @Test
    void anOrdinaryAccountIsSettledByOneStatement() {
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        statistics.clear();

        User found = find();

        assertThat(statistics.getPrepareStatementCount()).isEqualTo(1);
        assertThat(found.getTeam().getName()).isEqualTo("First");
        assertThat(found.getRolesAsString()).isEqualTo("ROLE_USER");
    }

    @Test
    void aDeletedSupabaseAccountIsNotFound() {
        jdbc.update("DELETE FROM auth.users WHERE id = ?", authId);
        assertThat(find()).isNull();
    }

    @Test
    void aCompanyAccountIsLeftToTheFullCheck() {
        jdbc.update(
                "INSERT INTO stirling_pdf.company_sso_bindings VALUES (?, ?)",
                UUID.randomUUID(),
                user.getId());
        assertThat(find()).as("bound by user").isNull();

        jdbc.update(
                "UPDATE stirling_pdf.company_sso_bindings SET auth_id = ?, user_id = -1", authId);
        assertThat(find()).as("bound by sign-in").isNull();
    }

    @Test
    void aMemberOfATeamThatRequiresCompanySignInIsLeftToTheFullCheck() {
        jdbc.update(
                "INSERT INTO stirling_pdf.company_sso_connections VALUES (?, ?, ?, false)",
                UUID.randomUUID(),
                team.getId(),
                UUID.randomUUID());
        assertThat(find()).as("offered, not required").isNotNull();

        jdbc.update("UPDATE stirling_pdf.company_sso_connections SET required = true");
        assertThat(find()).as("required").isNull();

        jdbc.update("UPDATE stirling_pdf.company_sso_connections SET provider_id = null");
        assertThat(find()).as("not set up yet").isNotNull();
    }

    @Test
    void blockingAnAccountForgetsItOnceCommitted() {
        inTransaction(
                () -> {
                    User changed = users.findById(user.getId()).orElseThrow();
                    changed.setEnabled(false);
                    users.flush();
                    verify(cache, never()).userChanged(user.getId());
                });
        verify(cache, atLeastOnce()).userChanged(user.getId());
    }

    @Test
    void changingARoleOrATeamForgetsTheAccount() {
        inTransaction(
                () ->
                        users.findById(user.getId())
                                .orElseThrow()
                                .getAuthorities()
                                .iterator()
                                .next()
                                .setAuthority("ROLE_ADMIN"));
        verify(cache, atLeastOnce()).userChanged(user.getId());

        clearInvocations(cache);
        join(team("Second"));
        verify(cache, atLeastOnce()).userChanged(user.getId());

        clearInvocations(cache);
        inTransaction(
                () ->
                        memberships.delete(
                                memberships
                                        .findByTeamIdAndUserId(team.getId(), user.getId())
                                        .orElseThrow()));
        verify(cache, atLeastOnce()).userChanged(user.getId());
    }

    @Test
    void renamingATeamForgetsItsMembers() {
        inTransaction(() -> teams.findById(team.getId()).orElseThrow().setName("Renamed"));
        verify(cache).teamChanged(team.getId());
    }

    private User find() {
        return supabaseUsers.findLinkedUserOutsideCompanySso(authId).orElse(null);
    }

    private void inTransaction(Runnable work) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> work.run());
    }

    private Team team(String name) {
        Team created = new Team();
        created.setName(name);
        return teams.saveAndFlush(created);
    }

    private void join(Team joined) {
        TeamMembership membership = new TeamMembership();
        membership.setTeam(joined);
        membership.setUser(user);
        membership.setRole(TeamRole.MEMBER);
        membership.setAcceptedAt(LocalDateTime.now());
        membership.setInvitedAt(LocalDateTime.now());
        memberships.saveAndFlush(membership);
    }
}
