package stirling.software.proprietary.security.service;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import jakarta.inject.Inject;

import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.repository.TeamRepository;
import stirling.software.proprietary.testsupport.jpa.JpaTest;

/**
 * Peers cold-booting a shared DB can each commit a "Default" row, because teams.name carries no
 * unique constraint. Every node must still converge on one team instead of failing to boot.
 */
@JpaTest
class TeamServiceDuplicateNameDbTest {

    @Inject private TeamRepository teamRepository;

    private Long saveTeam(String name) {
        Team team = new Team();
        team.setName(name);
        return teamRepository.saveAndFlush(team).getId();
    }

    @Test
    @DisplayName("two same-named rows really can be committed - the race is not hypothetical")
    void duplicateNamesArePersistable() {
        Long first = saveTeam(TeamService.DEFAULT_TEAM_NAME);
        Long second = saveTeam(TeamService.DEFAULT_TEAM_NAME);

        assertEquals(
                2,
                teamRepository.findAll().stream()
                        .filter(t -> TeamService.DEFAULT_TEAM_NAME.equals(t.getName()))
                        .count(),
                "no unique constraint on teams.name, so both inserts commit");
        assertEquals(true, first < second, "ids are monotonic, so 'lowest' is well defined");
    }

    @Test
    @DisplayName("getOrCreateDefaultTeam converges on the lowest id instead of throwing")
    void getOrCreateConvergesOnLowestId() {
        Long first = saveTeam(TeamService.DEFAULT_TEAM_NAME);
        saveTeam(TeamService.DEFAULT_TEAM_NAME);

        TeamService teamService = new TeamService(teamRepository);

        assertEquals(first, teamService.getOrCreateDefaultTeam().getId());
        assertEquals(
                first,
                teamService.getOrCreateDefaultTeam().getId(),
                "repeated calls must not drift between the duplicates");
    }

    @Test
    @DisplayName("the internal team converges the same way")
    void internalTeamConvergesOnLowestId() {
        Long first = saveTeam(TeamService.INTERNAL_TEAM_NAME);
        saveTeam(TeamService.INTERNAL_TEAM_NAME);

        assertEquals(first, new TeamService(teamRepository).getOrCreateInternalTeam().getId());
    }

    @Test
    @DisplayName("with no row at all it still creates one")
    void createsWhenAbsent() {
        Team created = new TeamService(teamRepository).getOrCreateDefaultTeam();

        assertEquals(TeamService.DEFAULT_TEAM_NAME, created.getName());
        assertEquals(
                created.getId(),
                teamRepository
                        .findFirstByNameOrderByIdAsc(TeamService.DEFAULT_TEAM_NAME)
                        .orElseThrow()
                        .getId());
    }
}
