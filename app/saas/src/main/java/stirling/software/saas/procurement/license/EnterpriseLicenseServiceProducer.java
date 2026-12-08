package stirling.software.saas.procurement.license;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;

import io.quarkus.arc.properties.IfBuildProperty;

import stirling.software.common.configuration.Conditions;

/** Both implementations exist at build time; stirling.keygen.enabled picks one at runtime. */
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
public class EnterpriseLicenseServiceProducer {

    @Produces
    @ApplicationScoped
    EnterpriseLicenseService enterpriseLicenseService(
            KeygenEnterpriseLicenseService keygen, MockEnterpriseLicenseService mock) {
        return Conditions.isActive(KeygenEnterpriseLicenseService.class) ? keygen : mock;
    }
}
