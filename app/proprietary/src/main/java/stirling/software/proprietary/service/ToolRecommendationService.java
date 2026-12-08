package stirling.software.proprietary.service;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import jakarta.enterprise.context.ApplicationScoped;

import lombok.RequiredArgsConstructor;

import stirling.software.common.configuration.Environment;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.data.ReadOnlyTransactional;
import stirling.software.proprietary.service.ToolUsageSignalService.TeamScope;
import stirling.software.proprietary.service.ToolUsageSignalService.ToolChainSummary;

/**
 * Scores "what tool next". Transitions out of the current tool dominate, then the caller's own
 * usage, their team's, and the whole install's. Scoring itself is cheap and uncached; the costly
 * aggregates are cached inside {@link ToolUsageSignalService} and shared by everyone.
 */
@ApplicationScoped
@RequiredArgsConstructor
public class ToolRecommendationService {

    // Relative signal strengths; transition-from-current-tool dominates by design.
    static final double WEIGHT_TRANSITION_USER = 5.0;
    static final double WEIGHT_TRANSITION_TEAM = 3.0;
    static final double WEIGHT_TRANSITION_GLOBAL = 2.0;
    static final double WEIGHT_FREQUENCY_USER = 2.0;
    static final double WEIGHT_FREQUENCY_TEAM = 1.25;
    static final double WEIGHT_FREQUENCY_GLOBAL = 0.75;

    static final int DEFAULT_LIMIT = 6;
    static final int MAX_LIMIT = 20;

    /** A single tool is not a workflow; two is the shortest thing worth automating. */
    static final int MIN_WORKFLOW_TOOLS = 2;

    private final ToolUsageSignalService signals;
    private final ToolKeyRegistry toolKeys;
    private final ApplicationProperties applicationProperties;
    private final Environment environment;

    public record ToolRecommendation(String toolKey, double score) {}

    /** Where an observed workflow was seen, narrowest scope first. */
    public enum WorkflowScope {
        USER,
        TEAM,
        GLOBAL
    }

    /**
     * A sequence of tools repeatedly applied to the same document - the raw material for turning a
     * habit into a pipeline.
     */
    public record ToolWorkflow(List<String> tools, long count, WorkflowScope scope) {}

    /**
     * Whether the install-wide tier may be consulted. On a self-hosted install "everyone here" is
     * one organisation and is exactly the signal wanted. In SaaS it is every customer on the
     * platform, so one tenant's aggregate usage would rank another's tools; there, a caller sees
     * only themselves and their teams.
     */
    boolean installWideSignalAllowed() {
        return !Arrays.asList(environment.getActiveProfiles()).contains("saas");
    }

    /**
     * The most repeated document workflows, the caller's own first and then topped up with their
     * team's and the install's. Chains already seen at a narrower scope are not repeated, so each
     * entry answers "who does this" as well as "what is it".
     */
    @ReadOnlyTransactional
    public List<ToolWorkflow> getWorkflows(String principal, int minLength, int limit) {
        if (!ToolUsageTrackingService.isUsageDataAllowed(applicationProperties)
                || principal == null) {
            return List.of();
        }
        int capped = limit <= 0 ? DEFAULT_LIMIT : Math.min(limit, MAX_LIMIT);
        int minTools = Math.max(MIN_WORKFLOW_TOOLS, minLength);
        long cutoff =
                ToolUsageTrackingService.currentEpochDay()
                        - applicationProperties.getToolRecommendations().getWindowDays();

        List<ToolWorkflow> workflows = new ArrayList<>();
        Set<List<String>> seen = new HashSet<>();
        collect(
                workflows,
                seen,
                signals.userChains(principal, cutoff, minTools, capped),
                WorkflowScope.USER,
                capped);
        TeamScope team = signals.resolveTeamScope(principal);
        if (team.hasMembers() && workflows.size() < capped) {
            collect(
                    workflows,
                    seen,
                    signals.teamChains(team, cutoff, minTools, capped),
                    WorkflowScope.TEAM,
                    capped);
        }
        if (installWideSignalAllowed() && workflows.size() < capped) {
            collect(
                    workflows,
                    seen,
                    signals.globalChains(cutoff, minTools, capped),
                    WorkflowScope.GLOBAL,
                    capped);
        }
        return List.copyOf(workflows);
    }

    private static void collect(
            List<ToolWorkflow> into,
            Set<List<String>> seen,
            List<ToolChainSummary> chains,
            WorkflowScope scope,
            int limit) {
        for (ToolChainSummary chain : chains) {
            if (into.size() >= limit) {
                return;
            }
            if (seen.add(chain.tools())) {
                into.add(new ToolWorkflow(chain.tools(), chain.count(), scope));
            }
        }
    }

    @ReadOnlyTransactional
    public List<ToolRecommendation> getRecommendations(
            String principal, String currentTool, int limit) {
        // Serving a ranking built from tracked history needs the same consent that recorded it.
        if (!ToolUsageTrackingService.isUsageDataAllowed(applicationProperties)
                || principal == null) {
            return List.of();
        }
        long today = ToolUsageTrackingService.currentEpochDay();
        long cutoff = today - applicationProperties.getToolRecommendations().getWindowDays();
        long recent = today - applicationProperties.getToolRecommendations().getRecentWindowDays();
        boolean installWide = installWideSignalAllowed();
        TeamScope team = signals.resolveTeamScope(principal);

        Map<String, Double> scores = new HashMap<>();
        if (currentTool != null) {
            merge(
                    scores,
                    from(signals.userTransitions(principal, cutoff, recent), currentTool),
                    WEIGHT_TRANSITION_USER);
            if (team.hasMembers()) {
                merge(
                        scores,
                        from(signals.teamTransitions(team, cutoff, recent), currentTool),
                        WEIGHT_TRANSITION_TEAM);
            }
            if (installWide) {
                merge(
                        scores,
                        from(signals.globalTransitions(cutoff, recent), currentTool),
                        WEIGHT_TRANSITION_GLOBAL);
            }
        }
        merge(scores, signals.userFrequency(principal, cutoff, recent), WEIGHT_FREQUENCY_USER);
        if (team.hasMembers()) {
            merge(scores, signals.teamFrequency(team, cutoff, recent), WEIGHT_FREQUENCY_TEAM);
        }
        if (installWide) {
            merge(scores, signals.globalFrequency(cutoff, recent), WEIGHT_FREQUENCY_GLOBAL);
        }

        // Never answer "what next" with the tool the user is already in. Keys are checked again
        // on the way out so rows left by a tool that has since been removed stay out of the UI.
        return scores.entrySet().stream()
                .filter(e -> !e.getKey().equals(currentTool))
                .filter(e -> toolKeys.isKnown(e.getKey()))
                .sorted(
                        Map.Entry.<String, Double>comparingByValue()
                                .reversed()
                                .thenComparing(Map.Entry.comparingByKey()))
                .limit(limit <= 0 ? DEFAULT_LIMIT : Math.min(limit, MAX_LIMIT))
                .map(e -> new ToolRecommendation(e.getKey(), round(e.getValue())))
                .toList();
    }

    /** One source tool's row of the transition matrix; empty when nothing has followed it yet. */
    private static Map<String, Double> from(
            Map<String, Map<String, Double>> transitions, String currentTool) {
        return transitions.getOrDefault(currentTool, Map.of());
    }

    /**
     * Adds one signal to the running scores, normalized against its own maximum so an install's
     * millions of runs cannot outweigh the handful that are personally the caller's.
     */
    private void merge(Map<String, Double> scores, Map<String, Double> signal, double weight) {
        double max = signal.values().stream().mapToDouble(Double::doubleValue).max().orElse(0);
        if (max <= 0) {
            return;
        }
        signal.forEach((tool, value) -> scores.merge(tool, weight * (value / max), Double::sum));
    }

    private static double round(double value) {
        return Math.round(value * 1000.0) / 1000.0;
    }
}
