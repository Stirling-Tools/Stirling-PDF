package stirling.software.common.security;

import java.util.List;

/** Tracks active sessions per principal. */
public interface SessionRegistry {

    List<Object> getAllPrincipals();

    List<SessionInformation> getAllSessions(Object principal, boolean includeExpiredSessions);

    SessionInformation getSessionInformation(String sessionId);

    void refreshLastRequest(String sessionId);

    void registerNewSession(String sessionId, Object principal);

    void removeSessionInformation(String sessionId);
}
