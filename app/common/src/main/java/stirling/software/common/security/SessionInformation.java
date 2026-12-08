package stirling.software.common.security;

import java.io.Serializable;
import java.util.Date;

/** A tracked login session for a principal. */
public class SessionInformation implements Serializable {

    private Date lastRequest;
    private final Object principal;
    private final String sessionId;
    private boolean expired;

    public SessionInformation(Object principal, String sessionId, Date lastRequest) {
        this.principal = principal;
        this.sessionId = sessionId;
        this.lastRequest = lastRequest;
    }

    public void expireNow() {
        expired = true;
    }

    public Date getLastRequest() {
        return lastRequest;
    }

    public Object getPrincipal() {
        return principal;
    }

    public String getSessionId() {
        return sessionId;
    }

    public boolean isExpired() {
        return expired;
    }

    public void refreshLastRequest() {
        lastRequest = new Date();
    }
}
