package stirling.software.saas.service;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.ToIntFunction;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.saas.model.SupabaseUser;
import stirling.software.saas.repository.SupabaseUserRepository;

/**
 * Service to periodically clean up anonymous users not seen for 30 days. Based on Supabase's
 * recommendation for anonymous user management.
 */
@Slf4j
@Service
@Profile("saas")
@RequiredArgsConstructor
public class AnonymousUserCleanupService {

    @Value("${app.auth.anonymous.enabled:true}")
    private boolean anonEnabled;

    @Value("${app.auth.anonymous.retention-days:30}")
    private int retentionDays;

    @Value("${app.auth.anonymous.cleanup-batch-size:100}")
    private int batchSize;

    private final UserRepository userRepository;
    private final SupabaseUserRepository supabaseUserRepository;
    private final PlatformTransactionManager transactionManager;

    /** Runs daily on every server; each guest is deleted by only one of them. */
    @Scheduled(cron = "0 0 2 * * ?")
    public void cleanup() {
        if (!anonEnabled || retentionDays <= 0) {
            return;
        }

        LocalDateTime cutoff = LocalDateTime.now().minusDays(retentionDays);
        int deleted =
                deleteInBatches(
                        supabaseUserRepository.findStaleGuests(cutoff),
                        ids -> deleteGuests(ids, cutoff));
        deleted +=
                deleteInBatches(
                        supabaseUserRepository.findOrphanedGuests(cutoff), this::deleteLocalUsers);
        log.info("Deleted {} guest accounts not used since {}", deleted, cutoff);
    }

    private int deleteGuests(List<UUID> ids, LocalDateTime cutoff) {
        List<SupabaseUser> locked = supabaseUserRepository.lockGuests(ids);
        // Checked again, as a long clean-up can reach a guest well after they were listed
        List<UUID> returned = supabaseUserRepository.findReturned(ids, cutoff);
        List<UUID> guests =
                locked.stream()
                        .map(SupabaseUser::getId)
                        .filter(id -> !returned.contains(id))
                        .toList();
        if (guests.isEmpty()) {
            return 0;
        }
        // First, because the database would delete these along with the Supabase accounts, but not
        // their settings, and those then block it
        deleteLocalUsers(supabaseUserRepository.findLocalIds(guests));
        supabaseUserRepository.deleteAllByIdInBatch(guests);
        return guests.size();
    }

    private int deleteLocalUsers(List<Long> ids) {
        if (!ids.isEmpty()) {
            supabaseUserRepository.deleteErrorTrackers(ids);
            supabaseUserRepository.deleteRoles(ids);
            // Deletes their settings too
            userRepository.deleteAllByIdInBatch(ids);
        }
        return ids.size();
    }

    /** One transaction per batch, so an account that cannot be deleted does not keep the others. */
    private <T> int deleteInBatches(List<T> ids, ToIntFunction<List<T>> delete) {
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        int deleted = 0;
        List<T> failed = new ArrayList<>();
        for (int from = 0; from < ids.size(); from += batchSize) {
            List<T> batch = ids.subList(from, Math.min(from + batchSize, ids.size()));
            try {
                deleted += transaction.execute(status -> delete.applyAsInt(batch));
            } catch (RuntimeException e) {
                failed.addAll(batch);
            }
        }
        int kept = 0;
        for (T id : failed) {
            try {
                deleted += transaction.execute(status -> delete.applyAsInt(List.of(id)));
            } catch (RuntimeException e) {
                if (kept++ == 0) {
                    log.warn("Could not delete guest account {}", id, e);
                }
            }
        }
        if (kept > 0) {
            log.warn("{} guest accounts could not be deleted", kept);
        }
        return deleted;
    }
}
