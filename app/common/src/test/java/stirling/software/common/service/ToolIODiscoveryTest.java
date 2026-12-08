package stirling.software.common.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;

import stirling.software.common.model.tool.ToolArity;
import stirling.software.common.model.tool.ToolFormat;
import stirling.software.common.model.tool.ToolIO;
import stirling.software.common.model.tool.ToolIOCase;
import stirling.software.common.model.tool.ToolIOSpec;
import stirling.software.common.model.tool.ToolIOWhen;
import stirling.software.common.web.EndpointRegistry;
import stirling.software.common.web.MediaType;

/**
 * The registry reads real {@code @ToolIO} annotations off real handler mappings. Everything else
 * checks the logic against a hand-built map, which would still pass if discovery silently found
 * nothing.
 */
class ToolIODiscoveryTest {

    @Path("/api/v1/fixture")
    static class FixtureController {

        @POST
        @Path("/rotate")
        @ToolIO(produces = ToolFormat.PDF)
        public String rotate() {
            return "";
        }

        @POST
        @Path("/split")
        @ToolIO(produces = ToolFormat.PDF, arity = ToolArity.SIMO)
        public String split() {
            return "";
        }

        @POST
        @Path("/add-password")
        @ToolIO(
                produces = ToolFormat.PDF_ENCRYPTED,
                cases =
                        @ToolIOCase(
                                when = {
                                    @ToolIOWhen(param = "password", matches = ""),
                                    @ToolIOWhen(param = "ownerPassword", matches = "")
                                },
                                produces = ToolFormat.PDF,
                                arity = ToolArity.SISO))
        public String addPassword() {
            return "";
        }

        @POST
        @Path("/undeclared")
        public String undeclared() {
            return "";
        }
    }

    @Path("/api/v1/misc")
    static class DispatchableFixtureController {

        @POST
        @Path("/fixture-session/{sessionId}/finalize")
        @ToolIO(produces = ToolFormat.PDF)
        public String finalizeSession() {
            return "";
        }

        @POST
        @Path("/fixture-undeclared")
        public String undeclared() {
            return "";
        }

        @GET
        @Path("/fixture-get-only")
        public String getOnly() {
            return "";
        }

        @POST
        @Path("/fixture-json")
        @Consumes(MediaType.APPLICATION_JSON_VALUE)
        public String json() {
            return "";
        }

        @POST
        @Path("/fixture-request-body")
        public String requestBody(Map<String, String> body) {
            return "";
        }

        @POST
        @Path("/fixture-generator")
        @Consumes(MediaType.MULTIPART_FORM_DATA_VALUE)
        public String generator() {
            return "";
        }

        @POST
        @Path("/fixture-any-content")
        @Consumes(MediaType.ALL_VALUE)
        public String anyContent() {
            return "";
        }
    }

    private static ToolIORegistry registry;

    @BeforeAll
    static void discover() {
        registry = new ToolIORegistry(null);
        registry.discoverToolIO(
                EndpointRegistry.scan(
                        List.of(FixtureController.class, DispatchableFixtureController.class)));
    }

    @Test
    void readsDeclarationsOffHandlerMethods() {
        ToolIOSpec rotate = registry.find("/api/v1/fixture/rotate").orElseThrow();
        assertEquals(ToolFormat.PDF, rotate.produces());
        assertEquals(ToolArity.SISO, rotate.arity());
        assertTrue(rotate.acceptsFormat(ToolFormat.PDF));
        assertFalse(rotate.acceptsFormat(ToolFormat.PDF_ENCRYPTED));
    }

    @Test
    void skipsMethodsWithNoDeclaration() {
        assertTrue(registry.find("/api/v1/fixture/undeclared").isEmpty());
    }

    @Test
    void carriesArityThroughToTheUnpackDecision() {
        assertTrue(registry.shouldUnpackZipResponse("/api/v1/fixture/split"));
        assertFalse(registry.shouldUnpackZipResponse("/api/v1/fixture/rotate"));
    }

    @Test
    void carriesCasesThroughToOutputResolution() {
        ToolIOSpec spec = registry.find("/api/v1/fixture/add-password").orElseThrow();
        assertEquals(
                ToolFormat.PDF_ENCRYPTED,
                spec.resolveOutput(Map.of("password", "x", "ownerPassword", "")).format());
        assertEquals(
                ToolFormat.PDF,
                spec.resolveOutput(Map.of("password", "", "ownerPassword", "")).format());
    }

    @Test
    void knowsDispatchablePostEndpointsWhetherOrNotTheyDeclareToolIO() {
        assertTrue(registry.isKnown("/api/v1/misc/fixture-undeclared"));
        assertFalse(registry.isKnown("/api/v1/misc/no-such-tool"));
    }

    @Test
    void doesNotKnowEndpointsThePipelineRunnerCannotDispatchTo() {
        assertFalse(registry.isKnown("/api/v1/misc/fixture-get-only"));
        // Declared, but outside InternalApiClient's allow-list.
        assertFalse(registry.isKnown("/api/v1/fixture/rotate"));
    }

    @Test
    void onlyKnowsEndpointsThatAcceptTheDispatchersMultipartForm() {
        assertFalse(registry.isKnown("/api/v1/misc/fixture-json"));
        assertFalse(registry.isKnown("/api/v1/misc/fixture-request-body"));
        assertTrue(registry.isKnown("/api/v1/misc/fixture-generator"));
        assertTrue(registry.isKnown("/api/v1/misc/fixture-any-content"));
    }

    @Test
    void matchesConcreteVariableRoutesWithoutAcceptingUnrelatedPaths() {
        String concrete = "/api/v1/misc/fixture-session/abc/finalize";
        assertTrue(registry.isKnown(concrete));
        assertEquals(ToolFormat.PDF, registry.find(concrete).orElseThrow().produces());
        assertFalse(registry.isKnown("/api/v1/misc/fixture-session/{sessionId}/finalize"));
        assertFalse(registry.isKnown(concrete + "/extra"));
        assertFalse(registry.isKnown("/api/v1/misc/fixture-session/abc/other"));
    }

    @Test
    void knowsEveryPathBeforeDiscoveryHasRun() {
        assertTrue(new ToolIORegistry(null).isKnown("/api/v1/misc/anything"));
    }

    @Test
    void exposesInputExtensionsForRunTimeFileChecks() {
        assertEquals(List.of("pdf"), registry.getExtensionTypes(false, "/api/v1/fixture/rotate"));
    }
}
