package stirling.software.saas.controller;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import org.jboss.resteasy.reactive.RestPath;
import stirling.software.common.security.PreAuthorize;
import stirling.software.common.security.Authentication;

import lombok.RequiredArgsConstructor;

import stirling.software.proprietary.accountlink.CloudOwnershipStatus;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.saas.service.SaasOwnershipHandoverService;
import stirling.software.saas.util.AuthenticationUtils;

/** Uses the same team-scoped handover checks as a linked server, with human authentication. */

@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/team/{teamId}/ownership")
@RequiredArgsConstructor
public class TeamOwnershipHandoverController {
    private final SaasOwnershipHandoverService handovers;
    private final UserRepository users;

    public record Request(String email, Long expectedLeaderId) {}

    @POST
    @Path("/status")
    @PreAuthorize("@teamSecurity.isTeamMember(#teamId)")
    public CloudOwnershipStatus status(@RestPath Long teamId,
            Request request) {
        return handovers.status(teamId, request.email());
    }

    @POST
    @Path("/transfer")
    @PreAuthorize("@teamSecurity.isTeamMember(#teamId)")
    public CloudOwnershipStatus transfer(@RestPath Long teamId,
            Request request) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        return handovers.change(
                teamId,
                request.email(),
                request.expectedLeaderId(),
                AuthenticationUtils.getCurrentUser(auth, users),
                "transfer");
    }
}
