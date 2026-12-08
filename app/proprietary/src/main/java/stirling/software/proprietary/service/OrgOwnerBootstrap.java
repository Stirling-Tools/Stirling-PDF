package stirling.software.proprietary.service;

import io.quarkus.arc.properties.UnlessBuildProperty;
import io.quarkus.runtime.StartupEvent;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@ApplicationScoped
@UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
@RequiredArgsConstructor
@Slf4j
public class OrgOwnerBootstrap {
    private final OrgOwnerService owners;

    public void restored(@Observes DatabaseRestored event) {
        owners.safeReconcile();
    }

    public void initialize(@Observes @jakarta.annotation.Priority(3) StartupEvent startupEvent) {
        try {
            owners.reconcile(System.getenv("STIRLING_ORG_OWNER_BREAK_GLASS"));
        } catch (RuntimeException e) {
            log.warn("Organization ownership could not be initialized", e);
        }
    }
}
