package stirling.software.proprietary.security.session;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.Role;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.database.repository.SessionRepository;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.filter.UserAuthenticationFilter;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.SessionEntity;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService;
import stirling.software.proprietary.security.service.UserService;

/** Activity rows are the only writer of the sessions table the admin roster reads (H2). */
@DataJpaTest
class SessionActivityDbTest {

    private static final Duration SESSION_TIMEOUT = Duration.ofMinutes(30);

    @Autowired private SessionRepository sessionRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private TeamRepository teamRepository;

    @PersistenceContext private EntityManager em;

    private SessionPersistentRegistry registry;
    private Team team;

    @BeforeEach
    void setUp() {
        registry = new SessionPersistentRegistry(sessionRepository);
        team = new Team();
        team.setName("engineering");
        team = teamRepository.save(team);
        SecurityContextHolder.clearContext();
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void signedInRequestShowsUpInTheRoster() throws Exception {
        User alice = saveUser("alice");
        saveUser("bob");
        UserService userService = mock(UserService.class);
        when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(alice));
        UserAuthenticationFilter filter =
                new UserAuthenticationFilter(
                        new ApplicationProperties.Security(),
                        userService,
                        mock(ApiKeyAuthenticationService.class),
                        registry,
                        true);
        // What JwtAuthenticationFilter leaves in the context for a valid bearer token.
        SecurityContextHolder.getContext()
                .setAuthentication(
                        new UsernamePasswordAuthenticationToken(
                                alice, null, alice.getAuthorities()));
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/auth/me");

        Instant before = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        filter.doFilter(request, new MockHttpServletResponse(), new MockFilterChain());
        flushAndClear();

        Map<String, Instant> lastRequest = latestRequestPerPrincipal();
        assertThat(lastRequest).containsOnlyKeys("alice");
        assertThat(lastRequest.get("alice")).isAfterOrEqualTo(before);
        assertThat(sessionRepository.findActivePrincipalsSince(before.minus(SESSION_TIMEOUT)))
                .containsExactly("alice");
        assertThat(sessionRepository.findLatestSessionByTeamId(team.getId()))
                .anySatisfy(
                        row -> {
                            assertThat(row[0]).isEqualTo("alice");
                            assertThat(row[1]).isNotNull();
                        });
    }

    @Test
    void repeatRequestsWithinTheIntervalWriteOnce() {
        User alice = saveUser("alice");
        registry.recordActivity(alice);
        flushAndClear();
        Instant backdated =
                Instant.now().minus(Duration.ofMinutes(10)).truncatedTo(ChronoUnit.MILLIS);
        setLastRequest(alice, backdated, false);

        registry.recordActivity(alice);
        flushAndClear();

        assertThat(activityRow(alice).getLastRequest()).isEqualTo(backdated);
    }

    @Test
    void activityRevivesAnExpiredRow() {
        User alice = saveUser("alice");
        registry.recordActivity(alice);
        flushAndClear();
        sessionRepository.expireOlderThan(Instant.now().plusSeconds(1));
        flushAndClear();
        assertThat(activityRow(alice).isExpired()).isTrue();

        // A fresh registry stands in for the throttle interval having passed.
        new SessionPersistentRegistry(sessionRepository).recordActivity(alice);
        flushAndClear();

        assertThat(activityRow(alice).isExpired()).isFalse();
        assertThat(sessionRepository.findAll()).hasSize(1);
    }

    @Test
    void purgeKeepsActivityButDropsOldServletSessions() {
        User alice = saveUser("alice");
        registry.recordActivity(alice);
        flushAndClear();
        Instant longAgo = Instant.now().minus(Duration.ofDays(90));
        setLastRequest(alice, longAgo, true);
        SessionEntity servletSession = new SessionEntity();
        servletSession.setSessionId("4F1C2A9E0B7D4E61A3C5F80912DE47AB");
        servletSession.setPrincipalName("alice");
        servletSession.setLastRequest(longAgo);
        servletSession.setExpired(true);
        sessionRepository.save(servletSession);
        flushAndClear();

        int purged = registry.purgeExpiredSessions(Duration.ofDays(30));
        flushAndClear();

        assertThat(purged).isEqualTo(1);
        assertThat(sessionRepository.findAll())
                .extracting(SessionEntity::getSessionId)
                .containsExactly(SessionPersistentRegistry.ACTIVITY_SESSION_PREFIX + alice.getId());
    }

    @Test
    void renameCarriesLastActiveAndDeleteClearsIt() {
        User alice = saveUser("alice");
        registry.recordActivity(alice);
        flushAndClear();

        registry.renamePrincipal("alice", "alice.smith");
        flushAndClear();
        assertThat(latestRequestPerPrincipal()).containsOnlyKeys("alice.smith");

        registry.removeAllSessions("alice.smith");
        flushAndClear();
        assertThat(sessionRepository.findAll()).isEmpty();
    }

    private User saveUser(String username) {
        User user = new User();
        user.setUsername(username);
        user.setEnabled(true);
        user.setTeam(team);
        new Authority(Role.USER.getRoleId(), user);
        return userRepository.save(user);
    }

    private SessionEntity activityRow(User user) {
        return sessionRepository
                .findById(SessionPersistentRegistry.ACTIVITY_SESSION_PREFIX + user.getId())
                .orElseThrow();
    }

    private void setLastRequest(User user, Instant lastRequest, boolean expired) {
        SessionEntity row = activityRow(user);
        row.setLastRequest(lastRequest);
        row.setExpired(expired);
        sessionRepository.save(row);
        flushAndClear();
    }

    private Map<String, Instant> latestRequestPerPrincipal() {
        Map<String, Instant> byPrincipal = new HashMap<>();
        List<Object[]> rows = sessionRepository.findLatestRequestPerPrincipal();
        for (Object[] row : rows) {
            byPrincipal.put((String) row[0], (Instant) row[1]);
        }
        return byPrincipal;
    }

    private void flushAndClear() {
        em.flush();
        em.clear();
    }

    @SpringBootConfiguration
    @EntityScan(
            basePackages = {
                "stirling.software.proprietary.security.model",
                "stirling.software.proprietary.model",
                "stirling.software.proprietary.access.model"
            })
    @EnableJpaRepositories(
            basePackages = {
                "stirling.software.proprietary.security.database.repository",
                "stirling.software.proprietary.security.repository",
                "stirling.software.proprietary.access.repository"
            })
    static class TestApp {}
}
