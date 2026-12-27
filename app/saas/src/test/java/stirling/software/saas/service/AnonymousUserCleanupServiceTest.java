package stirling.software.saas.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import java.time.LocalDateTime;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.saas.repository.SupabaseUserRepository;

/** When it runs and for which age. What it deletes: {@link AnonymousUserCleanupPostgresTest}. */
class AnonymousUserCleanupServiceTest {

    private final UserRepository users = mock(UserRepository.class);
    private final SupabaseUserRepository supabaseUsers = mock(SupabaseUserRepository.class);

    private void cleanup(boolean enabled, int retentionDays) {
        var service =
                new AnonymousUserCleanupService(
                        users, supabaseUsers, mock(PlatformTransactionManager.class));
        ReflectionTestUtils.setField(service, "anonEnabled", enabled);
        ReflectionTestUtils.setField(service, "retentionDays", retentionDays);
        ReflectionTestUtils.setField(service, "batchSize", 100);
        service.cleanup();
    }

    @ParameterizedTest
    @CsvSource({"false,30", "true,0", "true,-5"})
    void doesNothingWhenTurnedOff(boolean enabled, int retentionDays) {
        cleanup(enabled, retentionDays);

        verifyNoInteractions(users, supabaseUsers);
    }

    @Test
    void looksForGuestsOlderThanTheRetention() {
        LocalDateTime expected = LocalDateTime.now().minusDays(7);

        cleanup(true, 7);

        ArgumentCaptor<LocalDateTime> cutoff = ArgumentCaptor.forClass(LocalDateTime.class);
        verify(supabaseUsers).findStaleGuests(cutoff.capture());
        verify(supabaseUsers).findOrphanedGuests(cutoff.getValue());
        assertThat(cutoff.getValue()).isBetween(expected, expected.plusMinutes(1));
        verify(users, never()).deleteAllByIdInBatch(any());
    }
}
