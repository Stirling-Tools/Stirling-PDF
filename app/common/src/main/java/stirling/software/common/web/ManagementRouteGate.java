package stirling.software.common.web;

import java.util.Arrays;
import java.util.Optional;
import java.util.function.BooleanSupplier;

import org.eclipse.microprofile.config.inject.ConfigProperty;

import io.vertx.ext.web.Router;
import io.vertx.ext.web.RoutingContext;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.inject.Instance;

import stirling.software.common.service.LicenseServiceInterface;

/**
 * Spring Actuator exposure: health is public, Prometheus only when listed in
 * management.endpoints.web.exposure.include (and, where licensed builds exist, Pro or higher, as
 * EnterpriseEndpointFilter required). Quarkus' own /q endpoints are never served.
 */
@ApplicationScoped
public class ManagementRouteGate {

    static final String PROMETHEUS = "/actuator/prometheus";

    @ConfigProperty(name = "management.endpoints.web.exposure.include")
    Optional<String> exposure;

    @jakarta.inject.Inject Instance<LicenseServiceInterface> licenses;

    void init(@Observes Router router) {
        boolean listed = exposed(exposure.orElse("health"), "prometheus");
        // Runs after ContextPathRouter strips the prefix and reroutes
        router.route()
                .order(Integer.MIN_VALUE + 1)
                .handler(ctx -> handle(ctx, () -> listed && licensed()));
    }

    // Read per request: the licence can change at runtime
    private boolean licensed() {
        return !licenses.isResolvable() || licenses.get().isRunningProOrHigher();
    }

    static void handle(RoutingContext ctx, BooleanSupplier prometheus) {
        String path = ctx.normalizedPath();
        boolean quarkusInternal = path.equals("/q") || path.startsWith("/q/");
        boolean metrics = path.equals(PROMETHEUS) || path.startsWith(PROMETHEUS + "/");
        boolean hiddenMetrics = metrics && !prometheus.getAsBoolean();
        if (quarkusInternal || hiddenMetrics) {
            ctx.response().setStatusCode(404).end();
            return;
        }
        ctx.next();
    }

    static boolean exposed(String include, String endpoint) {
        return Arrays.stream(include.split(","))
                .map(String::trim)
                .anyMatch(e -> e.equals("*") || e.equalsIgnoreCase(endpoint));
    }
}
