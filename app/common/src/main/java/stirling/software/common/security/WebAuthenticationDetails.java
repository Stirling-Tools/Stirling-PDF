package stirling.software.common.security;

import java.io.Serializable;
import java.util.Objects;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;

/** Remote address and session id captured at authentication time. */
public class WebAuthenticationDetails implements Serializable {

    private final String remoteAddress;
    private final String sessionId;

    public WebAuthenticationDetails(HttpServletRequest request) {
        this.remoteAddress = request.getRemoteAddr();
        HttpSession session = request.getSession(false);
        this.sessionId = session != null ? session.getId() : null;
    }

    public WebAuthenticationDetails(String remoteAddress, String sessionId) {
        this.remoteAddress = remoteAddress;
        this.sessionId = sessionId;
    }

    public String getRemoteAddress() {
        return remoteAddress;
    }

    public String getSessionId() {
        return sessionId;
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof WebAuthenticationDetails d
                && Objects.equals(remoteAddress, d.remoteAddress)
                && Objects.equals(sessionId, d.sessionId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(remoteAddress, sessionId);
    }

    @Override
    public String toString() {
        return getClass().getSimpleName()
                + " [RemoteIpAddress="
                + remoteAddress
                + ", SessionId="
                + sessionId
                + "]";
    }
}
