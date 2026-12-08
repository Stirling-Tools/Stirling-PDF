package stirling.software.common.web.resource;

import java.util.ArrayList;
import java.util.List;

/** Spring's ResourceHandlerRegistry: handlers are tried in registration order. */
public class ResourceHandlerRegistry {

    private final List<ResourceHandlerRegistration> registrations = new ArrayList<>();

    public ResourceHandlerRegistration addResourceHandler(String... patterns) {
        ResourceHandlerRegistration registration = new ResourceHandlerRegistration(patterns);
        registrations.add(registration);
        return registration;
    }

    public List<ResourceHandlerRegistration> getRegistrations() {
        return List.copyOf(registrations);
    }
}
