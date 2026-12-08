package stirling.software.SPDF.config;

import io.vertx.core.http.HttpHeaders;
import io.vertx.ext.web.Router;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;

/** springdoc served /v1/api-docs as JSON; SmallRye defaults to YAML unless asked for JSON. */
@ApplicationScoped
public class OpenApiJsonDefault {

    void init(@Observes Router router) {
        router.routeWithRegex("/v1/api-docs(/[^/]+)?")
                .order(Integer.MIN_VALUE + 1)
                .handler(
                        ctx -> {
                            String accept = ctx.request().getHeader(HttpHeaders.ACCEPT);
                            boolean wantsYaml = accept != null && accept.contains("yaml");
                            if (ctx.request().getParam("format") == null && !wantsYaml) {
                                ctx.request().headers().set(HttpHeaders.ACCEPT, "application/json");
                            }
                            ctx.next();
                        });
    }
}
