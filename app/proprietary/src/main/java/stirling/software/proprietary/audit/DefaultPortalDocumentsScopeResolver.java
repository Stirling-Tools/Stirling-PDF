package stirling.software.proprietary.audit;

import jakarta.enterprise.context.ApplicationScoped;

/** Self-hosted default: any portal user sees the whole-server documents queue. */
@ApplicationScoped
public class DefaultPortalDocumentsScopeResolver implements PortalDocumentsScopeResolver {

    @Override
    public PortalAuditScope resolve() {
        return PortalAuditScope.server();
    }
}
