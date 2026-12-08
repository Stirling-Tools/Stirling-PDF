package stirling.software.saas.accountlink;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.PATCH;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import org.jboss.resteasy.reactive.RestPath;
import stirling.software.common.annotations.api.HiddenApi;
import java.util.List;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;


import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;

import lombok.extern.slf4j.Slf4j;

import stirling.software.saas.accountlink.LeaderTeamResolver.LeaderTeam;

/** Team-wide management of linked instances (combined billing). */
@Slf4j
@HiddenApi

@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/account-link")
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@ConditionalOnProperty(name = "stirling.billing.account-link.enabled", havingValue = "true")
public class AccountLinkController {

    private final AccountLinkService service;
    private final LeaderTeamResolver leaderTeams;

    public AccountLinkController(AccountLinkService service, LeaderTeamResolver leaderTeams) {
        this.service = service;
        this.leaderTeams = leaderTeams;
    }

    public record InstanceRow(
            Long instanceId,
            String deviceId,
            String name,
            String createdAt,
            String lastSeenAt,
            boolean revoked,
            Integer seatCount,
            String seatsReportedAt) {}

    @GET
    @Path("/instances")
    @RolesAllowed({"**"})
    public ResponseEntity<List<InstanceRow>> list() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        LeaderTeam lt = leaderTeams.resolve(auth);
        if (lt.error() != null) {
            return ResponseEntity.status(lt.error()).build();
        }
        List<InstanceRow> rows =
                service.list(lt.teamId()).stream()
                        .map(
                                i ->
                                        new InstanceRow(
                                                i.getInstanceId(),
                                                i.getDeviceId(),
                                                i.getName(),
                                                i.getCreatedAt() != null
                                                        ? i.getCreatedAt().toString()
                                                        : null,
                                                i.getLastSeenAt() != null
                                                        ? i.getLastSeenAt().toString()
                                                        : null,
                                                i.getRevokedAt() != null,
                                                i.getSeatCount(),
                                                i.getSeatsReportedAt() == null
                                                        ? null
                                                        : i.getSeatsReportedAt().toString()))
                        .toList();
        return ResponseEntity.ok(rows);
    }

    @POST
    @Path("/instances/{instanceId}/revoke")
    @RolesAllowed({"**"})
    public ResponseEntity<Void> revoke(@RestPath Long instanceId) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        LeaderTeam lt = leaderTeams.resolve(auth);
        if (lt.error() != null) {
            return ResponseEntity.status(lt.error()).build();
        }
        boolean ok = service.revoke(lt.teamId(), instanceId);
        return ok ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    public record RenameRequest(@Size(max = 255) String name) {}

    @PATCH
    @Path("/instances/{instanceId}")
    public ResponseEntity<Void> rename(@RestPath Long instanceId,
            @Valid RenameRequest request) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        LeaderTeam lt = leaderTeams.resolve(auth);
        if (lt.error() != null) {
            return ResponseEntity.status(lt.error()).build();
        }
        boolean ok = service.rename(lt.teamId(), instanceId, request.name());
        return ok ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }
}
