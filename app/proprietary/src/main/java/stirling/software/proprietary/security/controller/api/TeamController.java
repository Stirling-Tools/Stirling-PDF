package stirling.software.proprietary.security.controller.api;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;

import jakarta.annotation.security.RolesAllowed;
import jakarta.transaction.Transactional;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.access.model.PrincipalType;
import stirling.software.proprietary.access.repository.ResourceGrantRepository;
import stirling.software.proprietary.integration.repository.IntegrationConfigRepository;
import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.config.PremiumEndpoint;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.security.service.TeamMembershipService;
import stirling.software.proprietary.security.service.TeamService;

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/team")
@Tag(
        name = "Team",
        description =
                """
                Team management and collaboration services for organized document processing workflows.

                This endpoint group enables organizations to structure collaborative document processing
                activities through team-based organization and resource management.

                Common use cases:
                • Department-based processing, project collaboration, and cross-functional coordination
                • Client-specific team isolation, temporary project teams, and training coordination
                • Compliance team coordination for regulatory processing

                Business applications:
                • Matrix organization support, client service delivery, and cost center allocation
                • Scalable collaboration, knowledge management, and team-based quality assurance

                Operational scenarios:
                • Large-scale processing coordination and temporary team formation
                • M&A integration, remote collaboration, and knowledge transfer management

                Target users: Team leaders, project managers, and organizations requiring structured
                collaborative environments for document processing activities.
                """)
@Slf4j
@RequiredArgsConstructor
@PremiumEndpoint
public class TeamController {

    private final TeamRepository teamRepository;
    private final UserRepository userRepository;
    private final ResourceGrantRepository resourceGrantRepository;
    private final IntegrationConfigRepository integrationConfigRepository;
    private final TeamMembershipService teamMembershipService;

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/create")
    public ResponseEntity<?> createTeam(@NotNull @RestForm String name) {
        if (name == null || name.isBlank()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Team name is required."));
        }
        name = name.trim();
        if (teamRepository.existsByNameIgnoreCase(name)) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("error", "Team name already exists."));
        }
        Team team = new Team();
        team.setName(name);
        teamRepository.save(team);
        return ResponseEntity.ok(Map.of("message", "Team created successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/rename")
    @Transactional
    public ResponseEntity<?> renameTeam(
            @NotNull @RestForm Long teamId, @NotNull @RestForm String newName) {
        if (newName == null || newName.isBlank()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Team name is required."));
        }
        newName = newName.trim();
        Optional<Team> existing = teamRepository.findById(teamId);
        if (existing.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "Team not found."));
        }
        if (teamRepository.existsByNameIgnoreCase(newName)) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("error", "Team name already exists."));
        }
        Team team = existing.get();

        // Prevent renaming the Internal team
        if (team.getName().equals(TeamService.INTERNAL_TEAM_NAME)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot rename Internal team."));
        }

        if (team.getName().equals(TeamService.DEFAULT_TEAM_NAME)) {
            Team replacement = new Team();
            replacement.setName(newName);
            replacement = teamRepository.save(replacement);

            List<User> members = userRepository.findAllByTeam(team);
            for (User member : members) {
                member.setTeam(replacement);
            }
            userRepository.saveAll(members);
            members.forEach(teamMembershipService::syncMembership);

            return ResponseEntity.ok(
                    Map.of(
                            "message",
                            "Team created and Default members moved successfully",
                            "teamId",
                            replacement.getId()));
        }

        team.setName(newName);
        teamRepository.save(team);
        return ResponseEntity.ok(Map.of("message", "Team renamed successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/delete")
    @Transactional
    public ResponseEntity<?> deleteTeam(@NotNull @RestForm Long teamId) {
        Optional<Team> teamOpt = teamRepository.findById(teamId);
        if (teamOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "Team not found."));
        }

        Team team = teamOpt.get();

        if (TeamService.INTERNAL_TEAM_NAME.equals(team.getName())
                || TeamService.DEFAULT_TEAM_NAME.equals(team.getName())) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot delete " + team.getName() + " team."));
        }

        long memberCount = userRepository.countByTeam(team);
        if (memberCount > 0) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(
                            Map.of(
                                    "error",
                                    "Team must be empty before deletion. Please remove all members first."));
        }

        if (integrationConfigRepository.existsByOwnerTeam_Id(teamId)) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(
                            Map.of(
                                    "error",
                                    "Team still owns integration configurations. Delete or reassign them first."));
        }

        // Team grants and membership rows would dangle once the team row is gone
        resourceGrantRepository.deleteByPrincipalTypeAndPrincipalId(PrincipalType.TEAM, teamId);
        teamMembershipService.deleteAllForTeam(teamId);
        teamRepository.delete(team);
        return ResponseEntity.ok(Map.of("message", "Team deleted successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/setOwner")
    @Transactional
    public ResponseEntity<?> setTeamOwner(
            @NotNull @RestForm Long teamId, @NotNull @RestForm Long userId) {
        return mutateOwner(teamId, userId, true);
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/removeOwner")
    @Transactional
    public ResponseEntity<?> removeTeamOwner(
            @NotNull @RestForm Long teamId, @NotNull @RestForm Long userId) {
        return mutateOwner(teamId, userId, false);
    }

    private ResponseEntity<?> mutateOwner(Long teamId, Long userId, boolean owner) {
        Optional<Team> teamOpt = teamRepository.findById(teamId);
        if (teamOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "Team not found."));
        }
        Team team = teamOpt.get();

        // System teams have no owners
        if (TeamService.INTERNAL_TEAM_NAME.equals(team.getName())
                || TeamService.DEFAULT_TEAM_NAME.equals(team.getName())) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "System teams cannot have owners."));
        }

        Optional<User> userOpt = userRepository.findById(userId);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }
        User user = userOpt.get();

        if (user.getTeam() == null || !user.getTeam().getId().equals(teamId)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "User must be a member of the team."));
        }

        if (owner) {
            teamMembershipService.setOwner(team, user);
            return ResponseEntity.ok(Map.of("message", "Team owner assigned successfully"));
        }
        teamMembershipService.removeOwner(team, user);
        return ResponseEntity.ok(Map.of("message", "Team owner removed successfully"));
    }

    @RolesAllowed({"ROLE_ADMIN"})
    @POST
    @Path("/addUser")
    @Transactional
    public ResponseEntity<?> addUserToTeam(
            @NotNull @RestForm Long teamId, @NotNull @RestForm Long userId) {

        // Find the team
        Optional<Team> teamOpt = teamRepository.findById(teamId);
        if (teamOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "Team not found."));
        }
        Team team = teamOpt.get();

        // Prevent adding users to the Internal team
        if (team.getName().equals(TeamService.INTERNAL_TEAM_NAME)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot add users to Internal team."));
        }

        // Find the user
        Optional<User> userOpt = userRepository.findById(userId);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "User not found."));
        }
        User user = userOpt.get();

        // Check if user is in the Internal team - prevent moving them
        if (user.getTeam() != null
                && user.getTeam().getName().equals(TeamService.INTERNAL_TEAM_NAME)) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", "Cannot move users from Internal team."));
        }

        // Assign user to team
        user.setTeam(team);
        userRepository.save(user);
        teamMembershipService.syncMembership(user);

        return ResponseEntity.ok(Map.of("message", "User added to team successfully"));
    }
}
