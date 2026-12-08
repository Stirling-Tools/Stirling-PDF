package stirling.software.proprietary.security.config;

import jakarta.annotation.Priority;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;

import stirling.software.common.service.LicenseServiceInterface;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseStatusException;

/**
 * Refuses {@code @PremiumEndpoint} work below Server.
 *
 * <p>Asks per request rather than holding the {@code runningProOrHigher} bean, which is a value
 * copied once at startup. The tier is not fixed for the life of the process: an admin can enter a
 * licence key, the scheduled recheck can find one lapsed, and a linked instance can have a Team
 * plan bought or cancelled under it. A snapshot grants a cancelled plan until someone restarts, and
 * the customer who stopped paying has no reason to.
 */
@PremiumEndpoint
@Interceptor
@Priority(Interceptor.Priority.PLATFORM_AFTER + 803) // innermost, like an unordered Spring aspect
public class PremiumEndpointAspect {

    private final LicenseServiceInterface licenseService;

    public PremiumEndpointAspect(LicenseServiceInterface licenseService) {
        this.licenseService = licenseService;
    }

    @AroundInvoke
    public Object checkPremiumAccess(InvocationContext joinPoint) throws Exception {
        if (!licenseService.isRunningProOrHigher()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "This endpoint requires a Server or Enterprise license");
        }
        return joinPoint.proceed();
    }
}
