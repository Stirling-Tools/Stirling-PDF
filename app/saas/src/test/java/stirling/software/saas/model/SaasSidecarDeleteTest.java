package stirling.software.saas.model;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.atomic.AtomicLong;

import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import stirling.software.proprietary.data.TransactionTemplate;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;

import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.saas.repository.SaasTeamExtensionsRepository;
import stirling.software.saas.repository.SaasUserExtensionsRepository;
import stirling.software.saas.test.TestJpa;

/**
 * The sidecars are removed by the database's {@code ON DELETE CASCADE}, which Hibernate does not
 * see as an entity-delete: with a second-level cache a primary-key lookup would serve the deleted
 * row until the region expired. Pins the lifecycle so re-enabling caching requires delete-path
 * eviction.
 */
class SaasSidecarDeleteTest {

    private TestJpa jpa;
    private UserRepository userRepository;
    private TeamRepository teamRepository;
    private SaasUserExtensionsRepository userExtensionsRepository;
    private SaasTeamExtensionsRepository teamExtensionsRepository;
    private EntityManagerFactory entityManagerFactory;
    private EntityManager entityManager;

    private TransactionTemplate tx;

    @BeforeEach
    void setUp() {
        jpa =
                TestJpa.boot(
                        Map.of(
                                "hibernate.cache.use_second_level_cache", "true",
                                "hibernate.cache.use_query_cache", "false",
                                "hibernate.cache.region.factory_class",
                                        "org.hibernate.cache.jcache.internal.JCacheRegionFactory",
                                "hibernate.javax.cache.provider",
                                        "com.github.benmanes.caffeine.jcache.spi.CaffeineCachingProvider",
                                "jakarta.persistence.sharedCache.mode", "ENABLE_SELECTIVE"),
                        "stirling.software.saas",
                        "stirling.software.proprietary.security.model",
                        "stirling.software.proprietary.model");
        userRepository = jpa.repository(UserRepository.class);
        teamRepository = jpa.repository(TeamRepository.class);
        userExtensionsRepository = jpa.repository(SaasUserExtensionsRepository.class);
        teamExtensionsRepository = jpa.repository(SaasTeamExtensionsRepository.class);
        entityManagerFactory = jpa.emf();
        entityManager = jpa.em();
        tx = new TransactionTemplate(jpa.platformTransactionManager());
    }

    @AfterEach
    void tearDown() {
        jpa.close();
    }

    @Test
    void deletedUserSidecarIsNotReadable() {
        AtomicLong userId = new AtomicLong();
        tx.executeWithoutResult(
                status -> {
                    User user = new User();
                    user.setUsername("cascade-delete-user");
                    user.setPassword("x");
                    user = userRepository.save(user);
                    userId.set(user.getId());
                    userExtensionsRepository.save(new SaasUserExtensions(user));
                    entityManager.flush();
                });

        tx.executeWithoutResult(
                status -> userExtensionsRepository.findById(userId.get()).orElseThrow());

        // The real deletion path: UserService.deleteUser ends in userRepository.delete(user).
        tx.executeWithoutResult(
                status ->
                        userRepository.delete(userRepository.findById(userId.get()).orElseThrow()));

        tx.executeWithoutResult(
                status ->
                        assertThat(userExtensionsRepository.findById(userId.get()))
                                .as(
                                        "a cascade-deleted sidecar must not be resolved after the parent"
                                                + " delete commits")
                                .isEmpty());
        assertThat(entityManagerFactory.getCache().contains(SaasUserExtensions.class, userId.get()))
                .isFalse();
    }

    @Test
    void deletedTeamSidecarIsNotReadable() {
        AtomicLong teamId = new AtomicLong();
        tx.executeWithoutResult(
                status -> {
                    Team team = new Team();
                    team.setName("cascade-delete-team");
                    team = teamRepository.save(team);
                    teamId.set(team.getId());
                    SaasTeamExtensions extensions = new SaasTeamExtensions();
                    extensions.setTeam(team);
                    teamExtensionsRepository.save(extensions);
                    entityManager.flush();
                });

        tx.executeWithoutResult(
                status -> teamExtensionsRepository.findById(teamId.get()).orElseThrow());

        // The real deletion path: TeamController deletes the row through the repository.
        tx.executeWithoutResult(
                status ->
                        teamRepository.delete(teamRepository.findById(teamId.get()).orElseThrow()));

        tx.executeWithoutResult(
                status ->
                        assertThat(teamExtensionsRepository.findById(teamId.get()))
                                .as(
                                        "a cascade-deleted sidecar must not be resolved after the parent"
                                                + " delete commits")
                                .isEmpty());
        assertThat(entityManagerFactory.getCache().contains(SaasTeamExtensions.class, teamId.get()))
                .isFalse();
    }

}
