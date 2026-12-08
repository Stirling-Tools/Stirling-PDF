package stirling.software.saas.cache;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.atomic.AtomicReference;

import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import stirling.software.proprietary.data.TransactionTemplate;

import jakarta.persistence.EntityManagerFactory;

import stirling.software.saas.legal.LegalConsent;
import stirling.software.saas.legal.LegalConsentRepository;
import stirling.software.saas.test.TestJpa;

/**
 * Boots the SaaS entities under the same fail-fast cache strategy production uses. A typo in a SaaS
 * {@code @Cache} region would otherwise pass the proprietary suite and fail only in a SaaS runtime,
 * and an uncached SaaS entity would silently skip the second-level cache.
 */
class SaasSecondLevelCacheTest {

    private TestJpa jpa;
    private LegalConsentRepository consentRepository;
    private EntityManagerFactory entityManagerFactory;

    private Statistics statistics;
    private TransactionTemplate txTemplate;

    @BeforeEach
    void setUp() {
        // SaaS entities associate back to proprietary ones, so both join one unit as at runtime
        jpa =
                TestJpa.boot(
                        Map.of(
                                "hibernate.cache.use_second_level_cache", "true",
                                "hibernate.cache.use_query_cache", "false",
                                "hibernate.cache.region.factory_class",
                                        "org.hibernate.cache.jcache.internal.JCacheRegionFactory",
                                "hibernate.javax.cache.provider",
                                        "com.github.benmanes.caffeine.jcache.spi.CaffeineCachingProvider",
                                "hibernate.javax.cache.missing_cache_strategy", "fail",
                                "hibernate.javax.cache.cache_manager", TestJpa.declaredRegions(),
                                "hibernate.generate_statistics", "true",
                                "jakarta.persistence.sharedCache.mode", "ENABLE_SELECTIVE"),
                        "stirling.software.saas",
                        "stirling.software.proprietary");
        consentRepository = jpa.repository(LegalConsentRepository.class);
        entityManagerFactory = jpa.emf();
        statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        txTemplate = new TransactionTemplate(jpa.platformTransactionManager());
        statistics.clear();
    }

    @AfterEach
    void tearDown() {
        jpa.close();
    }

    @Test
    void saasConsentRegionCachesAcrossTransactions() {
        AtomicReference<Long> consentIdRef = new AtomicReference<>();

        txTemplate.executeWithoutResult(
                status -> {
                    LegalConsent consent = new LegalConsent();
                    consent.setTeamId(7L);
                    consent.setUserId(42L);
                    consent.setDocumentId("eula");
                    consent.setDocumentVersion("2026.09");
                    consent.setContext("trial");
                    consentIdRef.set(consentRepository.save(consent).getConsentId());
                });

        txTemplate.executeWithoutResult(
                status -> {
                    LegalConsent loaded =
                            consentRepository.findById(consentIdRef.get()).orElseThrow();
                    assertThat(loaded.getDocumentId()).isEqualTo("eula");
                });

        long hitsBefore = statistics.getSecondLevelCacheHitCount();

        txTemplate.executeWithoutResult(
                status -> {
                    LegalConsent loaded =
                            consentRepository.findById(consentIdRef.get()).orElseThrow();
                    assertThat(loaded.getDocumentVersion()).isEqualTo("2026.09");
                });

        assertThat(statistics.getSecondLevelCacheHitCount()).isGreaterThan(hitsBefore);
    }

}
