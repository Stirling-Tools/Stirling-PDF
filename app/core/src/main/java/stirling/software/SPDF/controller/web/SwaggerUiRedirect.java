package stirling.software.SPDF.controller.web;

import java.net.URI;

import org.eclipse.microprofile.openapi.annotations.Operation;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Response;

import stirling.software.common.web.ContextPath;

/** springdoc's /swagger-ui.html entry point, now served by Quarkus under /swagger-ui/. */
@Path("/swagger-ui.html")
public class SwaggerUiRedirect {

    @GET
    @Operation(hidden = true)
    public Response redirect() {
        return Response.status(Response.Status.FOUND)
                .location(URI.create(ContextPath.get() + "/swagger-ui/"))
                .build();
    }
}
