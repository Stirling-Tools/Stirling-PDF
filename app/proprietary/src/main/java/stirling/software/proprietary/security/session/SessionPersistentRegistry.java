package stirling.software.proprietary.security.session;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.security.core.session.SessionInformation;
import org.springframework.security.core.session.SessionRegistry;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.stereotype.Component;

import jakarta.transaction.Transactional;

import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.database.repository.SessionRepository;
import stirling.software.proprietary.security.model.SessionEntity;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.saml2.CustomSaml2AuthenticatedPrincipal;

/**
 * Owns the {@code sessions} table, which backs the admin roster's last-active and active-user
 * figures. Sign-in is a stateless JWT, so no servlet session ever registers here: each user's
 * activity is one row written by {@link #recordActivity(User)}.
 */
@Slf4j
@Component
public class SessionPersistentRegistry implements SessionRegistry {

    static final String ACTIVITY_SESSION_PREFIX = "activity:";

    // Keep well under the session timeout, or an active user expires between writes.
    static final Duration ACTIVITY_WRITE_INTERVAL = Duration.ofMinutes(5);

    private final SessionRepository sessionRepository;
    private final Runnable onFirstUse;
    private final AtomicBoolean firstUseSignalled = new AtomicBoolean();

    /** Construction without a first-use callback. */
    public SessionPersistentRegistry(SessionRepository sessionRepository) {
        this(sessionRepository, () -> {});
    }

    /**
     * @param onFirstUse runs at most once, on the first persisted session; a callback that fails is
     *     retried by the next registration
     */
    public SessionPersistentRegistry(SessionRepository sessionRepository, Runnable onFirstUse) {
        this.sessionRepository = sessionRepository;
        this.onFirstUse = onFirstUse;
    }

    private final Map<Long, Instant> lastActivityWrite = new ConcurrentHashMap<>();

    @Value("${server.servlet.session.timeout:30m}")
    private Duration defaultMaxInactiveInterval;

    /**
     * Stamps the user's last activity, writing at most once per {@link #ACTIVITY_WRITE_INTERVAL}
     * per user on this instance. Never throws: a failed write only leaves the roster stale.
     */
    public void recordActivity(User user) {
        if (user == null || user.getId() == null || user.getUsername() == null) {
            return;
        }
        Instant now = Instant.now();
        Instant previous = lastActivityWrite.get(user.getId());
        if (previous != null && previous.plus(ACTIVITY_WRITE_INTERVAL).isAfter(now)) {
            return;
        }
        // Only the thread that swaps the stamp writes, so parallel requests cost one write.
        boolean claimed =
                previous == null
                        ? lastActivityWrite.putIfAbsent(user.getId(), now) == null
                        : lastActivityWrite.replace(user.getId(), previous, now);
        if (!claimed) {
            return;
        }
        SessionEntity activity = new SessionEntity();
        // Keyed by id, not name, so a rename keeps the row and a long username still fits.
        activity.setSessionId(ACTIVITY_SESSION_PREFIX + user.getId());
        activity.setPrincipalName(user.getUsername());
        activity.setLastRequest(now);
        activity.setExpired(false);
        try {
            sessionRepository.save(activity); // assigned id, so save merges: insert or update
            signalFirstUse();
        } catch (RuntimeException e) {
            log.warn(
                    "Could not record activity for user {}: {}",
                    user.getUsername(),
                    e.getMessage());
        }
    }

    /** Points the user's session rows at their new username so last-active survives a rename. */
    public void renamePrincipal(String previousUsername, String newUsername) {
        sessionRepository.renamePrincipal(previousUsername, newUsername);
    }

    /** Drops every session row for the principal, so a reused username starts with no history. */
    public void removeAllSessions(String principalName) {
        sessionRepository.deleteByPrincipalName(principalName);
    }

    @Override
    public List<Object> getAllPrincipals() {
        List<SessionEntity> sessions = sessionRepository.findAll();
        List<Object> principals = new ArrayList<>();
        for (SessionEntity session : sessions) {
            principals.add(session.getPrincipalName());
        }
        return principals;
    }

    @Override
    public List<SessionInformation> getAllSessions(
            Object principal, boolean includeExpiredSessions) {
        List<SessionInformation> sessionInformations = new ArrayList<>();
        String principalName = null;

        switch (principal) {
            case null -> {}
            case UserDetails detailsUser -> principalName = detailsUser.getUsername();
            case OAuth2User oAuth2User -> principalName = oAuth2User.getName();
            case CustomSaml2AuthenticatedPrincipal saml2User -> principalName = saml2User.name();
            case String stringUser -> principalName = stringUser;
            default -> {}
        }

        if (principalName != null) {
            List<SessionEntity> sessionEntities =
                    sessionRepository.findByPrincipalName(principalName);
            for (SessionEntity sessionEntity : sessionEntities) {
                if (includeExpiredSessions || !sessionEntity.isExpired()) {
                    sessionInformations.add(
                            new SessionInformation(
                                    sessionEntity.getPrincipalName(),
                                    sessionEntity.getSessionId(),
                                    Date.from(sessionEntity.getLastRequest())));
                }
            }
        }
        return sessionInformations;
    }

    @Override
    @Transactional
    public void registerNewSession(String sessionId, Object principal) {
        String principalName = null;

        switch (principal) {
            case null -> {}
            case UserDetails detailsUser -> principalName = detailsUser.getUsername();
            case OAuth2User oAuth2User -> principalName = oAuth2User.getName();
            case CustomSaml2AuthenticatedPrincipal saml2User -> principalName = saml2User.name();
            case String stringUser -> principalName = stringUser;
            default -> {}
        }

        if (principalName != null) {
            // Clear old sessions for the principal (unsure if needed)
            //            List<SessionEntity> existingSessions =
            //                    sessionRepository.findByPrincipalName(principalName);
            //            for (SessionEntity session : existingSessions) {
            //                session.setExpired(true);
            //                sessionRepository.save(session);
            //            }

            SessionEntity sessionEntity = new SessionEntity();
            sessionEntity.setSessionId(sessionId);
            sessionEntity.setPrincipalName(principalName);
            sessionEntity.setLastRequest(Instant.now()); // Set lastRequest to the current date
            sessionEntity.setExpired(false);
            sessionRepository.save(sessionEntity);
            signalFirstUse();
        }
    }

    /** Sessions restored from the database still need the expiry sweep. */
    @EventListener(ApplicationReadyEvent.class)
    public void armIfSessionsExist() {
        if (sessionRepository.count() > 0) {
            signalFirstUse();
        }
    }

    private void signalFirstUse() {
        if (firstUseSignalled.get()) {
            return;
        }
        try {
            onFirstUse.run();
            firstUseSignalled.set(true);
        } catch (RuntimeException e) {
            log.warn("First-use callback failed; a later registration will retry", e);
        }
    }

    @Override
    @Transactional
    public void removeSessionInformation(String sessionId) {
        sessionRepository.deleteById(sessionId);
    }

    @Override
    @Transactional
    public void refreshLastRequest(String sessionId) {
        Optional<SessionEntity> sessionEntityOpt = sessionRepository.findById(sessionId);
        if (sessionEntityOpt.isPresent()) {
            SessionEntity sessionEntity = sessionEntityOpt.get();
            sessionEntity.setLastRequest(Instant.now()); // Update lastRequest to the current date
            sessionRepository.save(sessionEntity);
            // Registration can fail after startup; restored sessions only touch this path.
            signalFirstUse();
        }
    }

    @Override
    public SessionInformation getSessionInformation(String sessionId) {
        Optional<SessionEntity> sessionEntityOpt = sessionRepository.findById(sessionId);
        if (sessionEntityOpt.isPresent()) {
            SessionEntity sessionEntity = sessionEntityOpt.get();
            return new SessionInformation(
                    sessionEntity.getPrincipalName(),
                    sessionEntity.getSessionId(),
                    Date.from(sessionEntity.getLastRequest()));
        }
        return null;
    }

    // Retrieve all non-expired sessions
    public List<SessionEntity> getAllSessionsNotExpired() {
        return sessionRepository.findByExpired(false);
    }

    // Retrieve all sessions
    public List<SessionEntity> getAllSessions() {
        return sessionRepository.findAll();
    }

    // Flag every session idle past the timeout.
    public int expireStaleSessions() {
        return sessionRepository.expireOlderThan(Instant.now().minus(defaultMaxInactiveInterval));
    }

    /**
     * Purges sessions expired longer than the retention window. Activity rows are kept, as they are
     * the only record of when a user was last seen and number one per user.
     */
    public int purgeExpiredSessions(Duration retention) {
        return sessionRepository.deleteExpiredOlderThan(
                Instant.now().minus(retention), ACTIVITY_SESSION_PREFIX + "%");
    }

    // Mark a session as expired
    public void expireSession(String sessionId) {
        Optional<SessionEntity> sessionEntityOpt = sessionRepository.findById(sessionId);
        if (sessionEntityOpt.isPresent()) {
            SessionEntity sessionEntity = sessionEntityOpt.get();
            sessionEntity.setExpired(true); // Set expired to true
            sessionRepository.save(sessionEntity);
        }
    }

    // Get the maximum inactive interval for sessions
    public int getMaxInactiveInterval() {
        return (int) defaultMaxInactiveInterval.getSeconds();
    }

    // Retrieve a session entity by session ID
    public SessionEntity getSessionEntity(String sessionId) {
        return sessionRepository.findBySessionId(sessionId);
    }

    // Update session details by principal name
    public void updateSessionByPrincipalName(
            String principalName, boolean expired, Date lastRequest) {
        sessionRepository.saveByPrincipalName(expired, lastRequest.toInstant(), principalName);
    }

    // Find the latest session for a given principal name
    public Optional<SessionEntity> findLatestSession(String principalName) {
        List<SessionEntity> allSessions = sessionRepository.findByPrincipalName(principalName);
        if (allSessions.isEmpty()) {
            return Optional.empty();
        }

        // Sort sessions by lastRequest in descending order
        allSessions.sort((s1, s2) -> s2.getLastRequest().compareTo(s1.getLastRequest()));

        // The first session in the list is the latest session for the given principal name
        return Optional.of(allSessions.getFirst());
    }
}
