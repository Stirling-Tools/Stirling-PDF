package stirling.software.proprietary.security.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;

@ExtendWith(MockitoExtension.class)
class MfaServiceTest {

    @Mock private UserRepository userRepository;

    @InjectMocks private MfaService mfaService;

    @Test
    void setSecretStoresSecretAndDisablesMfa() throws Exception {
        User user = new User();
        user.getSettings().put(MfaService.MFA_LAST_USED_STEP_KEY, "10");
        when(userRepository.save(any(User.class))).thenAnswer(i -> i.getArgument(0));

        mfaService.setSecret(user, "NEWSECRET");

        assertEquals("NEWSECRET", user.getSettings().get(MfaService.MFA_SECRET_KEY));
        assertEquals("false", user.getSettings().get(MfaService.MFA_ENABLED_KEY));
        assertNull(user.getSettings().get(MfaService.MFA_LAST_USED_STEP_KEY));
        verify(userRepository, times(1)).save(user);
    }

    @Test
    void enableMfaSetsEnabledFlag() throws Exception {
        User user = new User();
        when(userRepository.save(any(User.class))).thenAnswer(i -> i.getArgument(0));

        mfaService.enableMfa(user);

        assertEquals("true", user.getSettings().get(MfaService.MFA_ENABLED_KEY));
        verify(userRepository, times(1)).save(user);
    }

    @Test
    void disableMfaClearsSecretAndUsage() throws Exception {
        User user = new User();
        user.getSettings().put(MfaService.MFA_SECRET_KEY, "SECRET");
        user.getSettings().put(MfaService.MFA_LAST_USED_STEP_KEY, "20");
        when(userRepository.save(any(User.class))).thenAnswer(i -> i.getArgument(0));

        mfaService.disableMfa(user);

        assertEquals("false", user.getSettings().get(MfaService.MFA_ENABLED_KEY));
        assertNull(user.getSettings().get(MfaService.MFA_SECRET_KEY));
        assertNull(user.getSettings().get(MfaService.MFA_LAST_USED_STEP_KEY));
        verify(userRepository, times(1)).save(user);
    }

    @Test
    void markTotpStepUsedTracksNewestStep() throws Exception {
        User user = new User();
        when(userRepository.save(any(User.class))).thenAnswer(i -> i.getArgument(0));

        assertTrue(mfaService.markTotpStepUsed(user, 100L));
        assertEquals("100", user.getSettings().get(MfaService.MFA_LAST_USED_STEP_KEY));
        verify(userRepository, times(1)).save(user);
    }

    @Test
    void markTotpStepUsedRejectsReplays() throws Exception {
        User user = new User();
        user.getSettings().put(MfaService.MFA_LAST_USED_STEP_KEY, "200");

        assertFalse(mfaService.markTotpStepUsed(user, 199L));
        assertFalse(mfaService.markTotpStepUsed(user, 200L));
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    void markTotpStepUsedRejectsMalformedStoredStepFailClosed() throws Exception {
        User user = new User();
        user.getSettings().put(MfaService.MFA_LAST_USED_STEP_KEY, "not-a-number");

        assertFalse(mfaService.markTotpStepUsed(user, 5L));
        assertEquals("not-a-number", user.getSettings().get(MfaService.MFA_LAST_USED_STEP_KEY));
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    void isTotpStepUsableRespectsLastStep() {
        User user = new User();
        user.getSettings().put(MfaService.MFA_LAST_USED_STEP_KEY, "50");

        assertFalse(mfaService.isTotpStepUsable(user, 50));
        assertFalse(mfaService.isTotpStepUsable(user, 40));
        assertTrue(mfaService.isTotpStepUsable(user, 51));
    }

    @Test
    void isTotpStepUsableFailsClosedOnMalformedStoredStep() {
        User user = new User();
        user.getSettings().put(MfaService.MFA_LAST_USED_STEP_KEY, "not-a-number");

        assertFalse(mfaService.isTotpStepUsable(user, 51));
    }

    @Test
    void isMfaRequiredDefaultsToFalse() {
        User user = new User();

        assertFalse(mfaService.isMfaRequired(user));
    }

    @Test
    void setMfaRequiredStoresFlag() throws Exception {
        User user = new User();
        when(userRepository.save(any(User.class))).thenAnswer(i -> i.getArgument(0));

        mfaService.setMfaRequired(user, true);

        assertEquals("true", user.getSettings().get(MfaService.MFA_REQUIRED_KEY));
        verify(userRepository, times(1)).save(user);
    }

    @Test
    void clearPendingSecretResetsValues() throws Exception {
        User user = new User();
        user.getSettings().put(MfaService.MFA_SECRET_KEY, "SECRET");
        user.getSettings().put(MfaService.MFA_LAST_USED_STEP_KEY, "12");
        when(userRepository.save(any(User.class))).thenAnswer(i -> i.getArgument(0));

        mfaService.clearPendingSecret(user);

        assertEquals("false", user.getSettings().get(MfaService.MFA_ENABLED_KEY));
        assertNull(user.getSettings().get(MfaService.MFA_SECRET_KEY));
        assertNull(user.getSettings().get(MfaService.MFA_LAST_USED_STEP_KEY));
        verify(userRepository, times(1)).save(user);
    }

    @Test
    void isMfaEnabledAndGetSecretReadSettings() {
        User user = new User();
        user.getSettings().put(MfaService.MFA_ENABLED_KEY, "true");
        user.getSettings().put(MfaService.MFA_SECRET_KEY, "SECRET");

        assertTrue(mfaService.isMfaEnabled(user));
        assertEquals("SECRET", mfaService.getSecret(user));
    }
}
