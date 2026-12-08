package stirling.software.proprietary.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.service.ToolRecommendationService.ToolRecommendation;
import stirling.software.proprietary.service.ToolRecommendationService.ToolWorkflow;
import stirling.software.proprietary.service.ToolRecommendationService.WorkflowScope;
import stirling.software.proprietary.service.ToolUsageSignalService.TeamScope;
import stirling.software.proprietary.service.ToolUsageSignalService.ToolChainSummary;
import stirling.software.proprietary.testsupport.MockEnvironment;

@ExtendWith(MockitoExtension.class)
class ToolRecommendationServiceTest {

    private static final String PRINCIPAL = "alice";

    /** Short stand-in names for real tools, so a ranking of eight stays readable. */
    private static final ToolKeyRegistry TOOL_KEYS =
            ToolKeyRegistry.forKeys(
                    Set.of(
                            "a",
                            "b",
                            "c",
                            "d",
                            "e",
                            "f",
                            "g",
                            "h",
                            "compare",
                            "compress",
                            "merge",
                            "ocr",
                            "split",
                            "watermark"));

    private static final TeamScope TEAM = new TeamScope(List.of(7L), List.of("bob", "carol"), true);

    @Mock private ToolUsageSignalService signalService;

    private ApplicationProperties properties;
    private MockEnvironment environment;
    private ToolRecommendationService service;

    @BeforeEach
    void setUp() {
        properties = new ApplicationProperties();
        environment = new MockEnvironment();
        service = new ToolRecommendationService(signalService, TOOL_KEYS, properties, environment);
        lenient().when(signalService.resolveTeamScope(anyString())).thenReturn(TeamScope.none());
        lenient()
                .when(signalService.userFrequency(anyString(), anyLong(), anyLong()))
                .thenReturn(Map.of());
        lenient().when(signalService.globalFrequency(anyLong(), anyLong())).thenReturn(Map.of());
        lenient()
                .when(signalService.userTransitions(anyString(), anyLong(), anyLong()))
                .thenReturn(Map.of());
        lenient().when(signalService.globalTransitions(anyLong(), anyLong())).thenReturn(Map.of());
        lenient()
                .when(signalService.teamFrequency(any(TeamScope.class), anyLong(), anyLong()))
                .thenReturn(Map.of());
        lenient()
                .when(signalService.teamTransitions(any(TeamScope.class), anyLong(), anyLong()))
                .thenReturn(Map.of());
    }

    private static List<String> toolKeys(List<ToolRecommendation> recommendations) {
        return recommendations.stream().map(ToolRecommendation::toolKey).toList();
    }

    private static ToolChainSummary chain(long count, String... tools) {
        return new ToolChainSummary(List.of(tools), count);
    }

    @Nested
    @DisplayName("Workflows")
    class Workflows {

        @BeforeEach
        void noChainsAnywhere() {
            lenient()
                    .when(signalService.userChains(anyString(), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of());
            lenient()
                    .when(
                            signalService.teamChains(
                                    any(TeamScope.class), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of());
            lenient()
                    .when(signalService.globalChains(anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of());
        }

        @Test
        @DisplayName("the caller's own repeated workflows come first")
        void ownWorkflowsFirst() {
            when(signalService.userChains(eq(PRINCIPAL), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(9, "compress", "watermark")));
            when(signalService.globalChains(anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(400, "split", "merge")));

            List<ToolWorkflow> result = service.getWorkflows(PRINCIPAL, 2, 6);

            assertThat(result)
                    .containsExactly(
                            new ToolWorkflow(
                                    List.of("compress", "watermark"), 9, WorkflowScope.USER),
                            new ToolWorkflow(List.of("split", "merge"), 400, WorkflowScope.GLOBAL));
        }

        @Test
        @DisplayName("a workflow already seen at a narrower scope is not repeated")
        void narrowerScopeWins() {
            when(signalService.userChains(eq(PRINCIPAL), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(2, "compress", "ocr")));
            when(signalService.globalChains(anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(900, "compress", "ocr")));

            assertThat(service.getWorkflows(PRINCIPAL, 2, 6))
                    .containsExactly(
                            new ToolWorkflow(List.of("compress", "ocr"), 2, WorkflowScope.USER));
        }

        @Test
        @DisplayName("SaaS serves only the caller's and team's workflows")
        void saasServesUserAndTeamWorkflowsOnly() {
            environment.setActiveProfiles("security", "saas");
            when(signalService.resolveTeamScope(PRINCIPAL)).thenReturn(TEAM);
            when(signalService.userChains(eq(PRINCIPAL), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(2, "compress", "ocr")));
            when(signalService.teamChains(eq(TEAM), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(9, "split", "merge")));

            assertThat(service.getWorkflows(PRINCIPAL, 2, 6))
                    .containsExactly(
                            new ToolWorkflow(List.of("compress", "ocr"), 2, WorkflowScope.USER),
                            new ToolWorkflow(List.of("split", "merge"), 9, WorkflowScope.TEAM));
            verify(signalService, never()).globalChains(anyLong(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("team workflows are only consulted for a team with other members")
        void soloTeamIsSkipped() {
            when(signalService.resolveTeamScope(PRINCIPAL)).thenReturn(TeamScope.none());

            service.getWorkflows(PRINCIPAL, 2, 6);

            verify(signalService, never())
                    .teamChains(any(TeamScope.class), anyLong(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("a team's workflows sit between the caller's own and the install's")
        void teamWorkflowsRankBetween() {
            when(signalService.resolveTeamScope(PRINCIPAL)).thenReturn(TEAM);
            when(signalService.userChains(eq(PRINCIPAL), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(1, "a", "b")));
            when(signalService.teamChains(eq(TEAM), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(2, "c", "d")));
            when(signalService.globalChains(anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(3, "e", "f")));

            assertThat(service.getWorkflows(PRINCIPAL, 2, 6))
                    .extracting(ToolWorkflow::scope)
                    .containsExactly(WorkflowScope.USER, WorkflowScope.TEAM, WorkflowScope.GLOBAL);
        }

        @Test
        @DisplayName("a single tool is never returned as a workflow")
        void minimumLengthIsTwo() {
            service.getWorkflows(PRINCIPAL, 1, 6);

            verify(signalService)
                    .userChains(
                            eq(PRINCIPAL),
                            anyLong(),
                            eq(ToolRecommendationService.MIN_WORKFLOW_TOOLS),
                            anyInt());
        }

        @Test
        @DisplayName("the limit is capped and never exceeded across scopes")
        void limitIsCapped() {
            when(signalService.userChains(eq(PRINCIPAL), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(9, "a", "b"), chain(8, "c", "d")));
            when(signalService.globalChains(anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(7, "e", "f")));

            assertThat(service.getWorkflows(PRINCIPAL, 2, 2)).hasSize(2);
            assertThat(service.getWorkflows(PRINCIPAL, 2, 999))
                    .hasSizeLessThanOrEqualTo(ToolRecommendationService.MAX_LIMIT);
        }

        @Test
        @DisplayName("external analytics being off still serves workflow history")
        void workflowsIgnoreExternalAnalytics() {
            properties.getSystem().setEnableAnalytics(false);
            when(signalService.userChains(eq(PRINCIPAL), anyLong(), anyInt(), anyInt()))
                    .thenReturn(List.of(chain(9, "a", "b")));

            assertThat(service.getWorkflows(PRINCIPAL, 2, 6)).isNotEmpty();
        }
    }

    @Nested
    @DisplayName("Scoring")
    class Scoring {

        @Test
        @DisplayName("transitions from the current tool outrank plain usage frequency")
        void transitionsOutrankFrequency() {
            when(signalService.userTransitions(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(Map.of("compare", Map.of("ocr", 8.0)));
            when(signalService.userFrequency(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(Map.of("merge", 150.0, "ocr", 3.0));

            List<ToolRecommendation> result = service.getRecommendations(PRINCIPAL, "compare", 6);

            assertThat(toolKeys(result)).containsExactly("ocr", "merge");
        }

        @Test
        @DisplayName("the user's own signal outranks an equally strong global signal")
        void userSignalOutranksGlobal() {
            when(signalService.userFrequency(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(Map.of("split", 6.0));
            when(signalService.globalFrequency(anyLong(), anyLong()))
                    .thenReturn(Map.of("compress", 6.0));

            List<ToolRecommendation> result = service.getRecommendations(PRINCIPAL, null, 6);

            assertThat(toolKeys(result)).containsExactly("split", "compress");
        }

        @Test
        @DisplayName("normalization stops huge global counts from swamping personal patterns")
        void globalCountsAreNormalized() {
            // Whole install uses compress a million times; the user personally always
            // reaches for OCR after compare. OCR must still win.
            when(signalService.userTransitions(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(Map.of("compare", Map.of("ocr", 15.0)));
            when(signalService.globalFrequency(anyLong(), anyLong()))
                    .thenReturn(Map.of("compress", 1_500_000.0));

            List<ToolRecommendation> result = service.getRecommendations(PRINCIPAL, "compare", 6);

            assertThat(toolKeys(result)).containsExactly("ocr", "compress");
        }

        @Test
        @DisplayName("team signals rank between personal and install-wide ones")
        void teamSignalsRankBetween() {
            when(signalService.resolveTeamScope(PRINCIPAL)).thenReturn(TEAM);
            when(signalService.userFrequency(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(Map.of("split", 5.0));
            when(signalService.teamFrequency(eq(TEAM), anyLong(), anyLong()))
                    .thenReturn(Map.of("merge", 5.0));
            when(signalService.globalFrequency(anyLong(), anyLong()))
                    .thenReturn(Map.of("compress", 5.0));

            List<ToolRecommendation> result = service.getRecommendations(PRINCIPAL, null, 6);

            assertThat(toolKeys(result)).containsExactly("split", "merge", "compress");
        }

        @Test
        @DisplayName("no team queries run for a user without teammates")
        void teamQueriesSkippedWithoutTeam() {
            service.getRecommendations(PRINCIPAL, "compare", 6);

            verify(signalService, never())
                    .teamFrequency(any(TeamScope.class), anyLong(), anyLong());
            verify(signalService, never())
                    .teamTransitions(any(TeamScope.class), anyLong(), anyLong());
        }

        @Test
        @DisplayName("the current tool is never recommended back to the user")
        void currentToolExcluded() {
            when(signalService.userFrequency(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(Map.of("compare", 55.0, "ocr", 3.0));

            List<ToolRecommendation> result = service.getRecommendations(PRINCIPAL, "compare", 6);

            assertThat(toolKeys(result)).containsExactly("ocr");
        }

        @Test
        @DisplayName("limit caps the list; non-positive limit falls back to the default")
        void limitApplied() {
            when(signalService.userFrequency(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(
                            Map.of(
                                    "a", 9.0, "b", 8.0, "c", 7.0, "d", 6.0, "e", 5.0, "f", 4.0, "g",
                                    3.0, "h", 2.0));

            assertThat(service.getRecommendations(PRINCIPAL, null, 2)).hasSize(2);
            assertThat(service.getRecommendations(PRINCIPAL, null, 0))
                    .hasSize(ToolRecommendationService.DEFAULT_LIMIT);
            assertThat(service.getRecommendations(PRINCIPAL, null, 999)).hasSize(8);
        }

        @Test
        @DisplayName("no usage data at all produces an empty list (frontend falls back)")
        void coldStartReturnsEmpty() {
            assertThat(service.getRecommendations(PRINCIPAL, "compare", 6)).isEmpty();
        }

        @Test
        @DisplayName("disabled feature returns empty without touching any signal")
        void disabledFeatureShortCircuits() {
            properties.getToolRecommendations().setEnabled(false);

            assertThat(service.getRecommendations(PRINCIPAL, "compare", 6)).isEmpty();
            verifyNoInteractions(signalService);
        }

        @Test
        @DisplayName("external analytics being off still ranks from usage")
        void recommendationsIgnoreExternalAnalytics() {
            properties.getSystem().setEnableAnalytics(false);
            when(signalService.userFrequency(eq(PRINCIPAL), anyLong(), anyLong()))
                    .thenReturn(Map.of("merge", 5.0));

            assertThat(toolKeys(service.getRecommendations(PRINCIPAL, null, 6)))
                    .containsExactly("merge");
        }

        @Test
        @DisplayName("no transition queries run when there is no current tool")
        void noTransitionQueriesWithoutContext() {
            service.getRecommendations(PRINCIPAL, null, 6);

            verify(signalService, never()).userTransitions(anyString(), anyLong(), anyLong());
            verify(signalService, never()).globalTransitions(anyLong(), anyLong());
        }
    }
}
