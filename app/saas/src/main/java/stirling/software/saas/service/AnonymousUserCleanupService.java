package stirling.software.saas.service;

import io.quarkus.arc.properties.IfBuildProperty;
import io.quarkus.scheduler.Scheduled;
import jakarta.enterprise.context.ApplicationScoped;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.eclipse.microprofile.config.inject.ConfigProperty;
import jakarta.transaction.Transactional;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.saas.repository.SupabaseUserRepository;

/**
 * Service to periodically clean up anonymous users older than 30 days. Based on Supabase's
 * recommendation for anonymous user management.
 */
@Slf4j
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@RequiredArgsConstructor
public class AnonymousUserCleanupService {

    @ConfigProperty(name = "app.auth.anonymous.enabled", defaultValue = "true")
    private boolean anonEnabled;

    @ConfigProperty(name = "app.auth.anonymous.retention-days", defaultValue = "30")
    private int retentionDays;

    @ConfigProperty(name = "app.auth.anonymous.cleanup-batch-size", defaultValue = "100")
    private int batchSize;

    private final UserRepository userRepository;
    private final SupabaseUserRepository supabaseUserRepository;

    /**
     * Scheduled task that runs daily to clean up anonymous users based on configured retention
     * policy. This follows Supabase's recommendation for anonymous user cleanup.
     */
    @Transactional
    @Scheduled(cron = "0 0 2 * * ?")
    public void cleanup() {
        if (!anonEnabled) {
            return;
        }

        if (retentionDays <= 0) {
            return;
        }

        LocalDateTime cutoffDate = LocalDateTime.now().minusDays(retentionDays);
        log.info("Removing accounts created before {}", cutoffDate);

        batchDeleteSupabaseUsers(cutoffDate, batchSize);
        batchDeleteUsers(cutoffDate, batchSize);
    }

    private void batchDeleteSupabaseUsers(LocalDateTime cutoffDate, int batchSize) {
        try (Stream<UUID> idStream =
                supabaseUserRepository.findByCreatedAtBeforeAndIsAnonymousTrue(cutoffDate)) {
            AtomicInteger counter = new AtomicInteger();

            idStream.collect(Collectors.groupingBy(id -> counter.getAndIncrement() / batchSize))
                    .values()
                    .forEach(supabaseUserRepository::deleteAllByIdInBatch);
        }
    }

    private void batchDeleteUsers(LocalDateTime cutoffDate, int batchSize) {
        try (Stream<Long> idStream =
                userRepository.findByUsernameIsNullAndCreatedAtBefore(cutoffDate)) {
            AtomicInteger counter = new AtomicInteger();

            idStream.collect(Collectors.groupingBy(id -> counter.getAndIncrement() / batchSize))
                    .values()
                    .forEach(userRepository::deleteAllByIdInBatch);
        }
    }
}
