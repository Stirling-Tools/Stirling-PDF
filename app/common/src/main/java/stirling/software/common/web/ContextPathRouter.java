package stirling.software.common.web;

import io.vertx.ext.web.Router;
import io.vertx.ext.web.RoutingContext;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;

/**
 * Serves the app under SYSTEM_ROOTURIPATH: strips the prefix and reroutes, 404s anything outside
 * it, as Spring's server.servlet.context-path did. Root-path is build-fixed in Quarkus.
 */
@ApplicationScoped
public class ContextPathRouter {

    static final String STRIPPED = "stirling.contextPathStripped";

    void init(@Observes Router router) {
        if (ContextPath.get().isEmpty()) {
            return;
        }
        router.route().order(Integer.MIN_VALUE).handler(ContextPathRouter::handle);
    }

    static void handle(RoutingContext ctx) {
        if (Boolean.TRUE.equals(ctx.get(STRIPPED))) {
            ctx.next();
            return;
        }
        String prefix = ContextPath.get();
        String path = ctx.request().path();
        if (path == null || !path.startsWith(prefix)) {
            ctx.response().setStatusCode(404).end();
            return;
        }
        String rest = path.substring(prefix.length());
        if (rest.isEmpty()) {
            String query = ctx.request().query();
            ctx.response()
                    .setStatusCode(302)
                    .putHeader("Location", prefix + "/" + (query == null ? "" : "?" + query))
                    .end();
            return;
        }
        if (!rest.startsWith("/")) {
            ctx.response().setStatusCode(404).end();
            return;
        }
        ctx.put(STRIPPED, Boolean.TRUE);
        String query = ctx.request().query();
        ctx.reroute(query == null ? rest : rest + "?" + query);
    }
}
