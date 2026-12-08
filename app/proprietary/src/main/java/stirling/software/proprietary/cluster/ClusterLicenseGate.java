package stirling.software.proprietary.cluster;

import io.quarkus.runtime.Startup;

import jakarta.annotation.PostConstruct;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.inject.Named;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.ConditionalOnProperty;

/**
 * Runtime license gate for cluster mode. Cluster mode requires a SERVER or ENTERPRISE license; the
 * SaaS flavor bypasses (no {@code runningProOrHigher} bean is published). It starts early (priority
 * 100) so it runs before any Valkey bean is constructed.
 */
@Startup(100) // before any Valkey bean is built
@ApplicationScoped
@ConditionalOnProperty(name = "cluster.enabled", havingValue = "true")
@Slf4j
public class ClusterLicenseGate {

    @Inject
    @Named("runningProOrHigher")
    jakarta.enterprise.inject.Instance<Boolean> runningProOrHigherInstance;

    @Inject
    private stirling.software.proprietary.security.configuration.ee.LicenseKeyChecker
            licenseChecker;

    @PostConstruct
    void verifyLicense() {
        Boolean runningProOrHigher =
                stirling.software.common.util.Beans.getIfAvailable(runningProOrHigherInstance);
        if (runningProOrHigher == null) {
            return; // saas flavor - licensed via Stripe elsewhere
        }
        if (!runningProOrHigher && !licenseChecker.isTeamOfflineExpired()) {
            throw new IllegalStateException(
                    "Cluster mode (cluster.enabled=true) requires a SERVER or"
                            + " ENTERPRISE license. Configure stirling.premium.key with a valid"
                            + " license key (contact sales@stirlingpdf.com to obtain one), or set"
                            + " cluster.enabled=false.");
        }
        log.info("Cluster license gate: SERVER/ENTERPRISE license verified, cluster mode allowed.");
    }
}
