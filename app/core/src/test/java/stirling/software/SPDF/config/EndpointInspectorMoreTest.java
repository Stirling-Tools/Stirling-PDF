package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import stirling.software.common.web.EndpointRegistry;
import stirling.software.common.web.EndpointRegistry.Endpoint;

@DisplayName("EndpointInspector (additional coverage)")
class EndpointInspectorMoreTest {

    private EndpointRegistry endpointRegistry;
    private EndpointInspector inspector;

    // Simple controller bean providing a handler method for HandlerMethod construction.
    static class DummyController {
        public String handle() {
            return "ok";
        }
    }

    @BeforeEach
    void setUp() {
        endpointRegistry = mock(EndpointRegistry.class);
        inspector = new EndpointInspector(endpointRegistry);
    }

    private Endpoint endpoint(String path, String... httpMethods) throws Exception {
        Method method = DummyController.class.getMethod("handle");
        return new Endpoint(
                Set.of(httpMethods), path, Set.of(), Set.of(), DummyController.class, method);
    }

    @SuppressWarnings("unchecked")
    private Set<String> validEndpoints() throws Exception {
        Field field = EndpointInspector.class.getDeclaredField("validGetEndpoints");
        field.setAccessible(true);
        return (Set<String>) field.get(inspector);
    }

    private void stubMapping(List<Endpoint> endpoints) {
        when(endpointRegistry.getEndpoints()).thenReturn(endpoints);
    }

    @Nested
    @DisplayName("onStart")
    class OnStart {

        @Test
        @DisplayName("discovers endpoints exactly once across repeated events")
        void discoversOnce() throws Exception {
            stubMapping(new ArrayList<>());

            inspector.onStart(null);
            inspector.onStart(null);

            org.mockito.Mockito.verify(endpointRegistry, org.mockito.Mockito.times(1))
                    .getEndpoints();

            Field discovered = EndpointInspector.class.getDeclaredField("endpointsDiscovered");
            discovered.setAccessible(true);
            assertThat(discovered.getBoolean(inspector)).isTrue();
        }
    }

    @Nested
    @DisplayName("discoverEndpoints")
    class DiscoverEndpoints {

        @Test
        @DisplayName("collects direct paths from a GET mapping")
        void collectsDirectPaths() throws Exception {
            stubMapping(List.of(endpoint("/dashboard", "GET")));

            Set<String> endpoints = inspector.getValidGetEndpoints();

            assertThat(endpoints).contains("/dashboard");
        }

        @Test
        @DisplayName("ignores non-GET only mappings")
        void ignoresPostOnly() throws Exception {
            stubMapping(List.of(endpoint("/save", "POST")));

            assertThat(inspector.getValidGetEndpoints()).doesNotContain("/save");
        }

        @Test
        @DisplayName("rewrites JAX-RS regex templates to plain path variables")
        void rewritesRegexTemplates() throws Exception {
            stubMapping(List.of(endpoint("/files/{path: .+}", "GET")));

            Set<String> endpoints = inspector.getValidGetEndpoints();

            assertThat(endpoints).contains("/files/{path}");
            assertThat(inspector.isValidGetEndpoint("/files/a/b")).isTrue();
        }
    }

    @Nested
    @DisplayName("getValidGetEndpoints")
    class GetValidGetEndpoints {

        @Test
        @DisplayName("triggers discovery when not yet discovered")
        void triggersDiscovery() throws Exception {
            stubMapping(new ArrayList<>());

            Set<String> endpoints = inspector.getValidGetEndpoints();

            // Empty discovery installs the fallback set.
            assertThat(endpoints).contains("/", "/**", "/api/**");
        }
    }

    @Nested
    @DisplayName("matching helpers")
    class MatchingHelpers {

        @Test
        @DisplayName("matchesPathSegments rejects a URI shorter than the pattern")
        void shorterUriDoesNotMatch() throws Exception {
            validEndpoints().clear();
            validEndpoints().add("/api/v1/convert");
            markDiscovered();

            assertThat(inspector.isValidGetEndpoint("/api")).isFalse();
        }

        @Test
        @DisplayName("wildcard with a star prefix matches the static portion")
        void starPrefixMatches() throws Exception {
            validEndpoints().clear();
            validEndpoints().add("/static/*");
            markDiscovered();

            assertThat(inspector.isValidGetEndpoint("/static/app.js")).isTrue();
        }

        private void markDiscovered() throws Exception {
            Field discovered = EndpointInspector.class.getDeclaredField("endpointsDiscovered");
            discovered.setAccessible(true);
            discovered.setBoolean(inspector, true);
        }
    }
}
