package stirling.software.proprietary.accountlink;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;

import org.eclipse.microprofile.config.ConfigProvider;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import stirling.software.common.configuration.Conditions;
import stirling.software.common.configuration.RelaxedConfigBinder;
import stirling.software.proprietary.testsupport.forkb.TestConfig;

/**
 * A stock install sets no metering property, so the bean condition and the bound default have to
 * agree on "on" by themselves: the meter accrues and the sync reports, or linked usage goes
 * unbilled.
 */
class UsageMeterServiceConditionTest {

    @AfterEach
    void resetConditions() {
        Conditions.reset();
    }

    @Test
    void metersWhenThePropertyIsAbsent() {
        try (var ignored = TestConfig.with(Map.of())) {
            Conditions.reset();
            assertThat(Conditions.isActive(UsageMeterService.class)).isTrue();
            assertThat(boundProperties().getMetering().isEnabled()).isTrue();
        }
    }

    @Test
    void turnsOffTogether() {
        try (var ignored =
                TestConfig.with(
                        Map.of("stirling.billing.account-link.metering.enabled", "false"))) {
            Conditions.reset();
            assertThat(Conditions.isActive(UsageMeterService.class)).isFalse();
            assertThat(boundProperties().getMetering().isEnabled()).isFalse();
        }
    }

    /** What the ConfigurationPropertiesBinder interceptor does to the bean after construction. */
    private static AccountLinkProperties boundProperties() {
        return new RelaxedConfigBinder(ConfigProvider.getConfig())
                .bind("stirling.billing.account-link", new AccountLinkProperties());
    }
}
