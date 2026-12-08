package stirling.software.proprietary.security.oauth2.client;

import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Registrations held in memory, keyed by registration id. */
public final class InMemoryClientRegistrationRepository
        implements ClientRegistrationRepository, Iterable<ClientRegistration> {

    private final Map<String, ClientRegistration> registrations;

    public InMemoryClientRegistrationRepository(ClientRegistration... registrations) {
        this(List.of(registrations));
    }

    public InMemoryClientRegistrationRepository(List<ClientRegistration> registrations) {
        if (registrations == null || registrations.isEmpty()) {
            throw new IllegalArgumentException("registrations cannot be empty");
        }
        Map<String, ClientRegistration> map = new LinkedHashMap<>();
        for (ClientRegistration registration : registrations) {
            if (map.putIfAbsent(registration.getRegistrationId(), registration) != null) {
                throw new IllegalStateException(
                        "Duplicate key " + registration.getRegistrationId());
            }
        }
        this.registrations = Collections.unmodifiableMap(map);
    }

    @Override
    public ClientRegistration findByRegistrationId(String registrationId) {
        return registrationId == null ? null : registrations.get(registrationId);
    }

    @Override
    public Iterator<ClientRegistration> iterator() {
        return registrations.values().iterator();
    }
}
