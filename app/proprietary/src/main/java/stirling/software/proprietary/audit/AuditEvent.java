package stirling.software.proprietary.audit;

import java.time.Instant;
import java.util.Collections;
import java.util.Map;

/** Immutable audit event, a drop-in for Spring Boot Actuator's {@code AuditEvent}. */
public class AuditEvent {

    private final Instant timestamp;
    private final String principal;
    private final String type;
    private final Map<String, Object> data;

    public AuditEvent(String principal, String type, Map<String, Object> data) {
        this(Instant.now(), principal, type, data);
    }

    public AuditEvent(Instant timestamp, String principal, String type, Map<String, Object> data) {
        if (timestamp == null || type == null) {
            throw new IllegalArgumentException("Timestamp and type must not be null");
        }
        this.timestamp = timestamp;
        this.principal = principal != null ? principal : "";
        this.type = type;
        this.data = Collections.unmodifiableMap(data != null ? data : Map.of());
    }

    public Instant getTimestamp() {
        return timestamp;
    }

    public String getPrincipal() {
        return principal;
    }

    public String getType() {
        return type;
    }

    public Map<String, Object> getData() {
        return data;
    }

    @Override
    public String toString() {
        return "AuditEvent [timestamp="
                + timestamp
                + ", principal="
                + principal
                + ", type="
                + type
                + ", data="
                + data
                + "]";
    }
}
