package stirling.software.SPDF.config;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Instance;

import stirling.software.common.configuration.interfaces.ShowAdminInterface;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.Beans;

@ApplicationScoped
class AppUpdateService {

    private final ApplicationProperties applicationProperties;

    private final ShowAdminInterface showAdmin;

    public AppUpdateService(
            ApplicationProperties applicationProperties, Instance<ShowAdminInterface> showAdmin) {
        this.applicationProperties = applicationProperties;
        this.showAdmin = Beans.getIfAvailable(showAdmin);
    }

    // Was an unused request-scoped bean; kept as a plain method
    public boolean shouldShow() {
        boolean showUpdate = applicationProperties.getSystem().isShowUpdate();
        boolean showAdminResult = showAdmin == null || showAdmin.getShowUpdateOnlyAdmins();
        return showUpdate && showAdminResult;
    }
}
