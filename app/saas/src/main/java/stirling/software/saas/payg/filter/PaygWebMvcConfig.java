package stirling.software.saas.payg.filter;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.enterprise.context.ApplicationScoped;
import stirling.software.common.web.mvc.InterceptorRegistry;
import stirling.software.common.web.mvc.WebMvcConfigurer;

import lombok.RequiredArgsConstructor;

import stirling.software.saas.payg.entitlement.EntitlementGuard;

/**
 * Wires the PAYG filter + interceptor into Spring MVC. Two registrations:
 *
 * <ul>
 *   <li>{@link PaygResponseBodyWrapperFilter} as a Servlet filter - a CDI filter bean with no
 *       explicit order, so it sits at the end of the filter chain (after all security filters) and
 *       limits itself to {@code /api/*}. Pure response-wrapping plumbing.
 *   <li>{@link PaygChargeInterceptor} as a Spring MVC interceptor — intercepts {@code /api/**} with
 *       admin/info/health exclusions.
 * </ul>
 */
@ApplicationScoped
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@RequiredArgsConstructor
public class PaygWebMvcConfig implements WebMvcConfigurer {

    private final PaygChargeInterceptor paygChargeInterceptor;
    private final EntitlementGuard entitlementGuard;

    /**
     * The {@code PaygChargeInterceptor} runs after the {@link #ENTITLEMENT_GUARD_ORDER guard}, so
     * {@code openProcess} only fires for requests the guard has admitted. See {@link
     * #ENTITLEMENT_GUARD_ORDER} for the full ordering rationale.
     */
    public static final int INTERCEPTOR_ORDER = 1000;

    /**
     * The {@code EntitlementGuard} runs BEFORE the charge interceptor. Spring runs interceptors in
     * ascending order on the way in and skips a later interceptor's {@code preHandle} (and its
     * {@code afterCompletion}) entirely once an earlier one returns {@code false} — so a request
     * the guard refuses (over its free allowance / spending cap, or with no subscription to bill)
     * short-circuits with its 402 before the charge interceptor ever runs. A blocked request
     * therefore never opens a process, materialises inputs, or writes a charge: a refused operation
     * must not bill, and running the guard first guarantees that structurally rather than by
     * compensating after the fact.
     */
    public static final int ENTITLEMENT_GUARD_ORDER = 900;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(paygChargeInterceptor)
                .addPathPatterns("/api/**")
                .excludePathPatterns("/api/v1/config/**", "/api/v1/info/**", "/api/v1/admin/**")
                .order(INTERCEPTOR_ORDER);

        registry.addInterceptor(entitlementGuard)
                .addPathPatterns("/api/**")
                .excludePathPatterns("/api/v1/config/**", "/api/v1/info/**", "/api/v1/admin/**")
                .order(ENTITLEMENT_GUARD_ORDER);
    }
}
