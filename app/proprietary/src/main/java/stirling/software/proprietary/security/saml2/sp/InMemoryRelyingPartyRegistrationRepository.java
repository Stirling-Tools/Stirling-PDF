package stirling.software.proprietary.security.saml2.sp;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Registrations held in memory, keyed by registration id. */
public final class InMemoryRelyingPartyRegistrationRepository
        implements RelyingPartyRegistrationRepository, Iterable<RelyingPartyRegistration> {

    private final Map<String, RelyingPartyRegistration> byId = new LinkedHashMap<>();

    public InMemoryRelyingPartyRegistrationRepository(RelyingPartyRegistration... registrations) {
        this(List.of(registrations));
    }

    public InMemoryRelyingPartyRegistrationRepository(
            List<RelyingPartyRegistration> registrations) {
        if (registrations == null || registrations.isEmpty()) {
            throw new IllegalArgumentException("registrations cannot be empty");
        }
        for (RelyingPartyRegistration r : registrations) {
            if (byId.putIfAbsent(r.getRegistrationId(), r) != null) {
                throw new IllegalStateException("Duplicate key " + r.getRegistrationId());
            }
        }
    }

    @Override
    public RelyingPartyRegistration findByRegistrationId(String registrationId) {
        return registrationId == null ? null : byId.get(registrationId);
    }

    @Override
    public RelyingPartyRegistration findUniqueByAssertingPartyEntityId(String entityId) {
        RelyingPartyRegistration match = null;
        for (RelyingPartyRegistration r : byId.values()) {
            if (r.getAssertingPartyMetadata().getEntityId().equals(entityId)) {
                if (match != null) {
                    return null;
                }
                match = r;
            }
        }
        return match;
    }

    @Override
    public Iterator<RelyingPartyRegistration> iterator() {
        return byId.values().iterator();
    }
}
