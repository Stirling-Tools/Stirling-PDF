package stirling.software.saas.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

import jakarta.enterprise.inject.Produces;
import jakarta.inject.Named;

import stirling.software.common.service.LicenseServiceInterface;

class SaasLicenseBeanCoverageTest {
    @Test
    void saasResolvesBothDynamicAndStartupInfrastructureEntitlements() throws Exception {
        SaasLicenseOverride override = new SaasLicenseOverride();
        LicenseServiceInterface license = override;
        assertThat(license.isRunningProOrHigher()).isTrue();
        assertThat(license.isRunningEE()).isTrue();
        assertThat(producer(override, "runningProOrHigher")).isEqualTo(true);
        assertThat(producer(override, "runningEE")).isEqualTo(true);
    }

    // Calls the @Produces @Named method CDI would resolve for that bean name
    private static Object producer(Object bean, String name) throws Exception {
        for (var m : bean.getClass().getMethods()) {
            Named named = m.getAnnotation(Named.class);
            if (m.isAnnotationPresent(Produces.class) && named != null && named.value().equals(name)) {
                return m.invoke(bean);
            }
        }
        throw new AssertionError("No producer named " + name);
    }
}
