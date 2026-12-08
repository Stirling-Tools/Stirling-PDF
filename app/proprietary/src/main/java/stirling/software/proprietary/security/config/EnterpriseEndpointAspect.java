package stirling.software.proprietary.security.config;

import jakarta.annotation.Priority;
import jakarta.inject.Named;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseStatusException;

@EnterpriseEndpoint
@Interceptor
@Priority(Interceptor.Priority.PLATFORM_AFTER + 803) // innermost, like an unordered Spring aspect
public class EnterpriseEndpointAspect {

    private final boolean runningEE;

    public EnterpriseEndpointAspect(@Named("runningEE") boolean runningEE) {
        this.runningEE = runningEE;
    }

    @AroundInvoke
    public Object checkEnterpriseAccess(InvocationContext joinPoint) throws Exception {
        if (!runningEE) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "This endpoint requires an Enterprise license");
        }
        return joinPoint.proceed();
    }
}
