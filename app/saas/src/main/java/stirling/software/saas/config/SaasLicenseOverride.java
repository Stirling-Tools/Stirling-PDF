package stirling.software.saas.config;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Named;
import jakarta.inject.Singleton;

import stirling.software.common.service.LicenseServiceInterface;

/**
 * SaaS infrastructure is licensed; tenant purchases are enforced by the billing entitlement gate.
 */
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@jakarta.enterprise.inject.Alternative
@jakarta.annotation.Priority(1)
public class SaasLicenseOverride implements LicenseServiceInterface {

    @Override
    public boolean isRunningProOrHigher() {
        return true;
    }

    @Override
    public boolean hasServerLicense() {
        return false;
    }

    @Override
    public boolean isRunningEE() {
        return true;
    }

    @Override
    public String getLicenseTypeName() {
        return "ENTERPRISE";
    }

    @Produces
    @Singleton
    @Named("runningProOrHigher")
    public boolean runningProOrHigherSaas() {
        return true;
    }

    @Produces
    @Singleton
    @Named("license")
    public String licenseTypeSaas() {
        return "ENTERPRISE";
    }

    @Produces
    @Singleton
    @Named("runningEE")
    public boolean runningEnterpriseSaas() {
        return true;
    }
}
