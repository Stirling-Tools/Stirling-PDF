package stirling.software.SPDF.service;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;

import stirling.software.common.configuration.Conditions;
import stirling.software.common.service.JobOwnershipService;

/** Both implementations exist at build time; security.enable-login picks one at runtime. */
@ApplicationScoped
public class JobOwnershipServiceProducer {

    @Produces
    @ApplicationScoped
    JobOwnershipService jobOwnershipService(
            JobOwnershipServiceImpl secured, NoOpJobOwnershipService open) {
        return Conditions.isActive(JobOwnershipServiceImpl.class) ? secured : open;
    }
}
