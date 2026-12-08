package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.lang.reflect.Field;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import stirling.software.common.web.EndpointRegistry;

class EndpointInspectorTest {

    private EndpointRegistry endpointRegistry;
    private EndpointInspector inspector;

    @BeforeEach
    void setUp() {
        endpointRegistry = mock(EndpointRegistry.class);
        inspector = new EndpointInspector(endpointRegistry);
    }

    @Test
    void isValidGetEndpointReturnsTrueForExactMatch() throws Exception {
        addEndpoints("/home", "/about");
        assertTrue(inspector.isValidGetEndpoint("/home"));
    }

    @Test
    void isValidGetEndpointReturnsFalseForUnknownEndpoint() throws Exception {
        addEndpoints("/home");
        assertFalse(inspector.isValidGetEndpoint("/unknown"));
    }

    @Test
    void isValidGetEndpointMatchesWildcardPattern() throws Exception {
        addEndpoints("/api/**");
        assertTrue(inspector.isValidGetEndpoint("/api/v1/test"));
    }

    @Test
    void isValidGetEndpointMatchesPathVariablePattern() throws Exception {
        addEndpoints("/users/{id}");
        assertTrue(inspector.isValidGetEndpoint("/users/123"));
    }

    @Test
    void isValidGetEndpointMatchesPathSegments() throws Exception {
        addEndpoints("/api/v1/convert");
        assertTrue(inspector.isValidGetEndpoint("/api/v1/convert/extra"));
    }

    @Test
    void isValidGetEndpointReturnsFalseForPartialNonMatch() throws Exception {
        addEndpoints("/api/v1/convert");
        assertFalse(inspector.isValidGetEndpoint("/other/path"));
    }

    @Test
    void getValidGetEndpointsReturnsDefensiveCopy() throws Exception {
        addEndpoints("/home");
        Set<String> first = inspector.getValidGetEndpoints();
        Set<String> second = inspector.getValidGetEndpoints();
        assertEquals(first, second);
        assertNotSame(first, second);
    }

    @Test
    void discoverEndpointsAddsFallbackWhenNoMappingsFound() {
        when(endpointRegistry.getEndpoints()).thenReturn(List.of());
        Set<String> endpoints = inspector.getValidGetEndpoints();
        assertTrue(endpoints.contains("/"));
        assertTrue(endpoints.contains("/**"));
    }

    @Test
    void wildcardPatternDoesNotMatchDifferentPrefix() throws Exception {
        addEndpoints("/admin/*");
        assertFalse(inspector.isValidGetEndpoint("/user/test"));
    }

    @Test
    void pathVariableWithDifferentPrefixDoesNotMatch() throws Exception {
        addEndpoints("/orders/{id}");
        assertFalse(inspector.isValidGetEndpoint("/products/123"));
    }

    /**
     * Helper to inject endpoints directly into the inspector's validGetEndpoints field and mark
     * endpoints as discovered.
     */
    private void addEndpoints(String... endpoints) throws Exception {
        Field validGetEndpointsField =
                EndpointInspector.class.getDeclaredField("validGetEndpoints");
        validGetEndpointsField.setAccessible(true);
        @SuppressWarnings("unchecked")
        Set<String> set = (Set<String>) validGetEndpointsField.get(inspector);
        set.clear();
        for (String ep : endpoints) {
            set.add(ep);
        }

        Field discoveredField = EndpointInspector.class.getDeclaredField("endpointsDiscovered");
        discoveredField.setAccessible(true);
        discoveredField.setBoolean(inspector, true);
    }
}
