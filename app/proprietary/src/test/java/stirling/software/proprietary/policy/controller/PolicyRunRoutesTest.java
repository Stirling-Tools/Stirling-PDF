package stirling.software.proprietary.policy.controller;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import java.util.Map;

import org.junit.jupiter.api.Test;

import jakarta.ws.rs.HttpMethod;
import jakarta.ws.rs.Path;

import stirling.software.common.web.mvc.HandlerMapping;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;

class PolicyRunRoutesTest {

    private static boolean matchesUri(String uri) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRequestURI(uri);
        return PolicyRunRoutes.matches(req);
    }

    private static boolean matchesPattern(String pattern) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, pattern);
        return PolicyRunRoutes.matches(req);
    }

    @Test
    void matchesTheFourExecuteRoutes() {
        assertThat(matchesUri("/api/v1/policies/run")).isTrue();
        assertThat(matchesUri("/api/v1/policies/run/stream")).isTrue();
        assertThat(matchesUri("/api/v1/policies/pol-123/run")).isTrue();
        assertThat(matchesUri("/api/v1/policies/pol-123/trigger")).isTrue();
    }

    @Test
    void excludesReadListAndCrudRoutes() {
        assertThat(matchesUri("/api/v1/policies")).isFalse(); // list + create
        assertThat(matchesUri("/api/v1/policies/runs")).isFalse();
        assertThat(matchesUri("/api/v1/policies/run/abc-run-id")).isFalse(); // GET /run/{runId}
        assertThat(matchesUri("/api/v1/policies/overview")).isFalse();
        assertThat(matchesUri("/api/v1/policies/triggers")).isFalse(); // NB: not "/trigger"
        assertThat(matchesUri("/api/v1/policies/order")).isFalse();
        assertThat(matchesUri("/api/v1/policies/pol-123")).isFalse();
        assertThat(matchesUri("/api/v1/policies/pol-123/processed-history")).isFalse();
    }

    @Test
    void isSegmentAnchoredAndContextPathTolerant() {
        assertThat(matchesUri("/stirling/api/v1/policies/pol-123/run")).isTrue();
        assertThat(matchesUri("/api/v1/policies-x/pol-123/run"))
                .isFalse(); // sibling, not the segment
        assertThat(matchesUri("/api/v1/sources/pol/run")).isFalse();
        assertThat(matchesUri("/api/v1/misc/compress-pdf")).isFalse();
    }

    /** Every request mapping on PolicyController, and whether it executes an automation. */
    private static final Map<String, Boolean> EXPECTED =
            Map.ofEntries(
                    Map.entry("/api/v1/policies", false), // base: list (GET) + create (POST)
                    Map.entry("/api/v1/policies/run", true),
                    Map.entry("/api/v1/policies/run/stream", true),
                    Map.entry("/api/v1/policies/run/{runId}", false),
                    Map.entry("/api/v1/policies/runs", false),
                    Map.entry("/api/v1/policies/order", false),
                    Map.entry("/api/v1/policies/overview", false),
                    Map.entry("/api/v1/policies/triggers", false),
                    Map.entry("/api/v1/policies/permissions", false),
                    Map.entry("/api/v1/policies/{policyId}", false), // GET + DELETE
                    Map.entry("/api/v1/policies/{policyId}/processed-history", false));

    // The execute {id} routes; kept as their own group.
    private static final Map<String, Boolean> EXPECTED_ID_EXECUTES =
            Map.of(
                    "/api/v1/policies/{policyId}/run", true,
                    "/api/v1/policies/{policyId}/trigger", true,
                    // Checks whether a chain could run; runs and stores nothing, so not billable.
                    "/api/v1/policies/validate", false);

    /**
     * Fail-safe: this matcher is the sole billing gate, so an unmatched execute route would run
     * automations for free. Reconstruct every mapping on PolicyController and assert its
     * classification is declared above - a new/renamed route lands as "unclassified" and fails the
     * build until someone decides whether it executes an automation.
     */
    @Test
    void everyControllerMappingIsClassified() {
        String base = classMapping();
        Arrays.stream(PolicyController.class.getDeclaredMethods())
                .filter(PolicyRunRoutesTest::isResourceMethod)
                .forEach(
                        m -> {
                            String pattern = base + methodMapping(m);
                            Boolean expected = expectedFor(pattern);
                            assertThat(expected)
                                    .as(
                                            "unclassified PolicyController route %s - add it to"
                                                    + " PolicyRunRoutesTest.EXPECTED",
                                            pattern)
                                    .isNotNull();
                            assertThat(matchesPattern(pattern))
                                    .as("PolicyRunRoutes classification of %s", pattern)
                                    .isEqualTo(expected);
                        });
    }

    private static Boolean expectedFor(String pattern) {
        if (EXPECTED.containsKey(pattern)) {
            return EXPECTED.get(pattern);
        }
        return EXPECTED_ID_EXECUTES.get(pattern);
    }

    private static boolean isResourceMethod(java.lang.reflect.Method m) {
        return Arrays.stream(m.getAnnotations())
                .anyMatch(a -> a.annotationType().isAnnotationPresent(HttpMethod.class));
    }

    private static String classMapping() {
        Path path = PolicyController.class.getAnnotation(Path.class);
        return path == null ? "" : path.value();
    }

    private static String methodMapping(java.lang.reflect.Method m) {
        Path path = m.getAnnotation(Path.class);
        return path == null ? "" : path.value();
    }
}
