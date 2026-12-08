package stirling.software.saas.accountlink;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import org.jboss.resteasy.reactive.RestHeader;
import org.jboss.resteasy.reactive.RestPath;
import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.security.Authentication;
import stirling.software.common.web.ResponseStatusException;

import lombok.RequiredArgsConstructor;

import stirling.software.proprietary.accountlink.CloudOwnershipCandidates;
import stirling.software.proprietary.accountlink.CloudOwnershipStatus;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.saas.service.SaasOwnershipHandoverService;
import stirling.software.saas.util.AuthenticationUtils;

/** Device reads cannot grant cloud ownership; mutations require the current human cloud leader. */

@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@ConditionalOnProperty(name = "stirling.billing.account-link.enabled", havingValue = "true")
@RequiredArgsConstructor
@stirling.software.common.annotations.HttpEndpoint
@Path("")
public class OwnershipHandoverController {
    private final AccountLinkService links;
    private final SaasOwnershipHandoverService handovers;
    private final UserRepository users;

    public record Request(String email, Long expectedLeaderId, Long expectedTargetId) {
        public Request(String email, Long expectedLeaderId) {
            this(email, expectedLeaderId, null);
        }
    }

    @GET
    @Path("/api/v1/instance/ownership/members")
    @RolesAllowed({"ROLE_LINKED_INSTANCE"})
    public CloudOwnershipCandidates candidates() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (!(auth instanceof LinkedInstanceAuthenticationToken token)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return handovers.candidates(token.getTeamId());
    }

    @POST
    @Path("/api/v1/instance/ownership/status")
    @RolesAllowed({"ROLE_LINKED_INSTANCE"})
    public CloudOwnershipStatus status(Request request) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (!(auth instanceof LinkedInstanceAuthenticationToken token)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return handovers.status(token.getTeamId(), request.email(), request.expectedTargetId());
    }

    @POST
    @Path("/api/v1/account-link/ownership/{action:invite|transfer}")
    @RolesAllowed({"**"})
    public CloudOwnershipStatus change(@RestPath String action,
            @RestHeader("X-Device-Id") String deviceId,
            @RestHeader("X-Device-Secret") String secret,
            Request request) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        LinkedInstance instance =
                links.resolveActiveInstance(deviceId, secret)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.FORBIDDEN, "LINK_CHANGED"));
        return handovers.changeFromInstance(
                instance,
                request.email(),
                request.expectedLeaderId(),
                AuthenticationUtils.getCurrentUser(auth, users),
                action,
                request.expectedTargetId());
    }
}
