package stirling.software.proprietary.audit;

import java.time.Instant;
import java.util.List;

/** Store for {@link AuditEvent}s, mirroring Spring Boot Actuator's interface. */
public interface AuditEventRepository {

    void add(AuditEvent event);

    List<AuditEvent> find(String principal, Instant after, String type);
}
