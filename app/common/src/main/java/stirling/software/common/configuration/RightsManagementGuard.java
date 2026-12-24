package stirling.software.common.configuration;

import org.springframework.context.annotation.Lazy;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Premium.ProFeatures.Microsoft;
import stirling.software.common.util.RightsManagementSupport;

/** Turns Purview protection off at startup where it cannot run, so nobody is offered it. */
@Slf4j
@Component
@Lazy(false)
public class RightsManagementGuard {

    public RightsManagementGuard(ApplicationProperties properties, Environment environment) {
        Microsoft microsoft = properties.getPremium().getProFeatures().getMicrosoft();
        if (!microsoft.rightsManagementEnabled()) {
            return;
        }
        Microsoft.RightsManagement rights = microsoft.getRightsManagement();
        RightsManagementSupport.problem(environment, rights.getHelperPath())
                .ifPresent(
                        problem -> {
                            // In memory only: settings.yml keeps what the admin chose.
                            rights.setEnabled(false);
                            log.warn(
                                    "Microsoft Purview protection is turned on in settings but"
                                            + " stays off: {}. It needs the x86_64 'fat' Docker"
                                            + " image.",
                                    problem);
                        });
    }
}
