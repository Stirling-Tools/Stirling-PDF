package stirling.software.saas.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;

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
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.saas.model.SupabaseUser;
import stirling.software.saas.repository.SupabaseUserRepository;

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Testcontainers(disabledWithoutDocker = true)
class AnonymousUserCleanupPostgresTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final LocalDateTime OLD = LocalDateTime.now().minusDays(31);
    private static final LocalDateTime RECENT = LocalDateTime.now().minusDays(29);

    @Autowired private UserRepository users;
    @Autowired private SupabaseUserRepository supabaseUsers;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactions;

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "create");
        registry.add("spring.jpa.properties.hibernate.default_schema", () -> "stirling_pdf");
        registry.add("spring.jpa.properties.hibernate.hbm2ddl.create_namespaces", () -> "true");
    }

    /** The keys Hibernate does not know about, as the SaaS migrations declare them. */
    @BeforeEach
    void asInSupabase() {
        jdbc.execute(
                """
                TRUNCATE stirling_pdf.users, auth.users CASCADE;
                CREATE TABLE IF NOT EXISTS auth.sessions (
                    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
                    created_at timestamptz, refreshed_at timestamp);
                ALTER TABLE stirling_pdf.users DROP CONSTRAINT IF EXISTS users_supabase_auth_id_fkey;
                ALTER TABLE stirling_pdf.users ADD CONSTRAINT users_supabase_auth_id_fkey
                    FOREIGN KEY (supabase_auth_id) REFERENCES auth.users(id) ON DELETE CASCADE;
                DROP TABLE IF EXISTS stirling_pdf.user_error_tracker, stirling_pdf.blocker;
                CREATE TABLE stirling_pdf.user_error_tracker (
                    user_id bigint NOT NULL REFERENCES stirling_pdf.users(user_id));
                CREATE TABLE stirling_pdf.blocker (
                    user_id bigint NOT NULL REFERENCES stirling_pdf.users(user_id));
                """);
    }

    private UUID account(boolean guest, LocalDateTime created) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO auth.users (id, email, is_sso_user, is_anonymous, created_at)"
                        + " VALUES (?, ?, false, ?, ?)",
                id,
                guest ? null : id + "@example.com",
                guest,
                created);
        return id;
    }

    /** With the setting that made the cleanup fail, and the role every guest gets. */
    private long local(UUID account, LocalDateTime created) {
        Long id =
                jdbc.queryForObject(
                        "INSERT INTO stirling_pdf.users (supabase_auth_id, created_at, updated_at)"
                                + " VALUES (?, ?, now()) RETURNING user_id",
                        Long.class,
                        account,
                        created);
        jdbc.update(
                "INSERT INTO stirling_pdf.user_settings (user_id, setting_key, setting_value)"
                        + " VALUES (?, 'language', 'en')",
                id);
        jdbc.update(
                "INSERT INTO stirling_pdf.authorities (authority, user_id)"
                        + " VALUES ('ROLE_LIMITED_API_USER', ?)",
                id);
        return id;
    }

    /** Supabase leaves {@code refreshed_at} empty until the guest first comes back. */
    private long guestBackAt(LocalDateTime signedIn, LocalDateTime refreshed) {
        UUID account = account(true, OLD);
        jdbc.update("INSERT INTO auth.sessions VALUES (?, ?, ?)", account, signedIn, refreshed);
        return local(account, OLD);
    }

    private long guest(LocalDateTime created) {
        return local(account(true, created), created);
    }

    private void cleanup(int batchSize) {
        cleanup(batchSize, supabaseUsers);
    }

    private void cleanup(int batchSize, SupabaseUserRepository accounts) {
        var service = new AnonymousUserCleanupService(users, accounts, transactions);
        ReflectionTestUtils.setField(service, "anonEnabled", true);
        ReflectionTestUtils.setField(service, "retentionDays", 30);
        ReflectionTestUtils.setField(service, "batchSize", batchSize);
        service.cleanup();
    }

    private List<Long> remaining() {
        return jdbc.queryForList(
                "SELECT user_id FROM stirling_pdf.users ORDER BY user_id", Long.class);
    }

    private long accounts() {
        return jdbc.queryForObject("SELECT count(*) FROM auth.users", Long.class);
    }

    @Test
    void deletesOldGuestsWithEverythingThatPointsAtThem() {
        long old = guest(OLD);
        jdbc.update("INSERT INTO stirling_pdf.user_error_tracker VALUES (?)", old);
        long recent = guest(RECENT);

        cleanup(100);

        assertThat(remaining()).containsExactly(recent);
        assertThat(accounts()).isEqualTo(1);
        assertThat(jdbc.queryForList("SELECT user_id FROM stirling_pdf.user_settings", Long.class))
                .containsExactly(recent);
    }

    @Test
    void keepsOldGuestsWhoHaveBeenBack() {
        long cameBack = guestBackAt(OLD, RECENT);
        long signedInAgain = guestBackAt(RECENT, null);
        guestBackAt(OLD, null);
        guestBackAt(OLD, OLD);

        cleanup(100);

        assertThat(remaining()).containsExactly(cameBack, signedInAgain);
        assertThat(accounts()).isEqualTo(2);
    }

    @Test
    void keepsAGuestWhoComesBackAfterBeingListed() {
        UUID account = account(true, OLD);
        long id = local(account, OLD);
        SupabaseUserRepository listedEarlier =
                mock(SupabaseUserRepository.class, delegatesTo(supabaseUsers));
        doReturn(List.of(account)).when(listedEarlier).findStaleGuests(any());
        jdbc.update("INSERT INTO auth.sessions VALUES (?, ?, ?)", account, OLD, RECENT);

        cleanup(100, listedEarlier);

        assertThat(remaining()).containsExactly(id);
    }

    @Test
    void keepsSomeoneWhoSignedUpButHasNotBeenBackSince() {
        long signedUp = local(account(false, OLD), OLD);

        cleanup(100);

        assertThat(remaining()).containsExactly(signedUp);
        assertThat(accounts()).isEqualTo(1);
    }

    @Test
    void deletesLocalGuestsWhoseAccountIsGone() {
        local(null, OLD);
        long recent = local(null, RECENT);

        cleanup(100);

        assertThat(remaining()).containsExactly(recent);
    }

    @Test
    void oneGuestThatCannotBeDeletedDoesNotKeepTheOthers() {
        IntStream.range(0, 5).forEach(i -> guest(OLD));
        long blocked = guest(OLD);
        jdbc.update("INSERT INTO stirling_pdf.blocker VALUES (?)", blocked);

        cleanup(4);

        assertThat(remaining()).containsExactly(blocked);
        assertThat(accounts()).isEqualTo(1);
    }

    @Test
    void aGuestAnotherServerIsDeletingIsLeftToIt() {
        UUID account = account(true, OLD);
        long id = local(account, OLD);

        new TransactionTemplate(transactions)
                .executeWithoutResult(
                        tx -> {
                            supabaseUsers.lockGuests(List.of(account));
                            try (var other = Executors.newSingleThreadExecutor()) {
                                other.submit(() -> cleanup(100)).get();
                            } catch (Exception e) {
                                throw new IllegalStateException(e);
                            }
                        });

        assertThat(remaining()).containsExactly(id);
    }

    @Test
    void severalServersAtOnceDeleteThemAll() throws Exception {
        IntStream.range(0, 200).forEach(i -> guest(OLD));

        try (var servers = Executors.newFixedThreadPool(5)) {
            List<? extends Future<?>> runs =
                    IntStream.range(0, 5).mapToObj(i -> servers.submit(() -> cleanup(20))).toList();
            for (Future<?> run : runs) run.get();
        }

        assertThat(remaining()).isEmpty();
        assertThat(accounts()).isZero();
    }

    @SpringBootConfiguration
    @EntityScan(
            basePackageClasses = SupabaseUser.class,
            basePackages = "stirling.software.proprietary")
    @EnableJpaRepositories(
            basePackageClasses = {UserRepository.class, SupabaseUserRepository.class},
            includeFilters =
                    @ComponentScan.Filter(
                            type = FilterType.ASSIGNABLE_TYPE,
                            classes = {UserRepository.class, SupabaseUserRepository.class}))
    static class TestApp {}
}
