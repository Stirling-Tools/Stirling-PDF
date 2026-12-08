package stirling.software.proprietary.accountlink;

import org.jboss.resteasy.reactive.RestHeader;
import org.jboss.resteasy.reactive.RestPath;

import io.quarkus.arc.properties.UnlessBuildProperty;

import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;

import stirling.software.common.security.Authentication;
import stirling.software.proprietary.service.OwnershipHandoverService;
import stirling.software.proprietary.service.OwnershipHandoverService.Status;

/** Only the local owner may prepare, resume or advance this server's ownership handover. */
@UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/ownership/handover")
@RolesAllowed({"ROLE_ADMIN"})
@RequiredArgsConstructor
public class LocalOwnershipHandoverController {
    private final OwnershipHandoverService handovers;

    @GET
    public Status current() {
        Authentication auth =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return handovers.current(auth);
    }

    @GET
    @Path("/members")
    public CloudOwnershipCandidates members() {
        Authentication auth =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return handovers.members(auth);
    }

    @POST
    @Path("/{targetId}")
    @stirling.software.common.web.OptionalBody
    public Status prepare(
            @RestPath Long targetId,
            @jakarta.validation.Valid OwnershipHandoverService.Selection selection) {
        Authentication auth =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return handovers.prepare(targetId, selection, auth);
    }

    @POST
    @Path("/cloud/{action:invite|transfer}")
    public Status cloud(
            @RestPath String action, @RestHeader("X-SaaS-Authorization") String bearer) {
        Authentication auth =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return handovers.changeCloud(auth, bearer, action);
    }

    // Spring answered a void handler with 200, JAX-RS with 204
    @DELETE
    public jakarta.ws.rs.core.Response cancel() {
        Authentication auth =
                stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        handovers.cancel(auth);
        return jakarta.ws.rs.core.Response.ok().build();
    }
}
