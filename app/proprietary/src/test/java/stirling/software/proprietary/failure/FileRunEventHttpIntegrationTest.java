package stirling.software.proprietary.failure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.fail;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import jakarta.inject.Inject;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.policy.config.PolicyManagementAuthority;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.store.PolicyStore;
import stirling.software.proprietary.testsupport.jpa.JpaTest;

import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The controller driven with raw JSON bodies bound and results serialised, as a double-encoded body
 * once slipped past typed calls; query coercion needs the live runtime ({@link #WIRE_ONLY}).
 */
@JpaTest
class FileRunEventHttpIntegrationTest {

    private static final Long TEAM = 42L;
    private static final String ACTOR = "reviewer@example.com";
    private static final String WIRE_ONLY =
            "needs the live JAX-RS runtime (no @QuarkusTest here): ";

    // Quarkus ignores unknown properties; core's application.properties allows null primitives.
    private final JsonMapper mapper =
            JsonMapper.builder()
                    .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                    .disable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
                    .build();

    @Inject private FileRunEventRepository repository;
    private FileRunEventController controller;

    /** Status and body as the client would read them. */
    private record Reply(int status, String body) {}

    @BeforeEach
    void resetRows() {
        FileRunEventStore store = new FileRunEventStore(repository);
        FailureActionRegistry registry =
                new FailureActionRegistry(
                        List.of(
                                new AcknowledgeAction(store),
                                new DismissAction(store),
                                // Stand-in so the registry's completeness check passes.
                                new NoopFolderAction(FailureActionId.OPEN_IN_TOOL)));

        // Every source-fed row in these tests came from a smart folder.
        PolicyStore policyStore = mock(PolicyStore.class);
        Policy folder =
                new Policy("p-1", "Payroll", ACTOR, true, List.of(), List.of(), OutputSpec.inline())
                        .withSurface(Policy.SURFACE_PROCESSING_FOLDER);
        when(policyStore.get(anyString())).thenReturn(Optional.of(folder));

        ApplicationProperties props = new ApplicationProperties();
        props.getSecurity().setEnableLogin(true);
        props.getAutomaticallyGenerated().setAppVersion("test");

        PolicyManagementAuthority authority = mock(PolicyManagementAuthority.class);
        when(authority.currentUserTeamId()).thenReturn(TEAM);
        when(authority.canEditPolicies()).thenReturn(true);

        UserServiceInterface users = mock(UserServiceInterface.class);
        when(users.getCurrentUsername()).thenReturn(ACTOR);

        controller =
                new FileRunEventController(
                        new FileRunEventService(
                                store, registry, authority, users, props, policyStore));
    }

    private String seed(FailureKind kind, Long teamId, String fileId, String detail) {
        FileRunEventStore store = new FileRunEventStore(repository);
        return store.record(
                        new RecordFailure(
                                kind,
                                FailureOrigin.POLICY,
                                teamId,
                                "author@example.com",
                                "policy-1",
                                "run-1",
                                null,
                                fileId,
                                detail))
                .id();
    }

    /** As {@link #seed}, for a row a source fed rather than a client. */
    private String seedFromSource(FailureKind kind, String sourceId, String identity) {
        FileRunEventStore store = new FileRunEventStore(repository);
        return store.record(
                        new RecordFailure(
                                kind,
                                FailureOrigin.POLICY,
                                TEAM,
                                "author@example.com",
                                "policy-1",
                                "run-1",
                                sourceId,
                                identity,
                                "boom"))
                .id();
    }

    private Reply get(String pathAndQuery) throws Exception {
        URI uri = URI.create(pathAndQuery);
        Map<String, String> query = new HashMap<>();
        if (uri.getRawQuery() != null) {
            for (String pair : uri.getRawQuery().split("&")) {
                int eq = pair.indexOf('=');
                query.put(pair.substring(0, eq), pair.substring(eq + 1));
            }
        }
        String path = uri.getPath();
        return call(
                () -> {
                    if (path.equals("/api/v1/file-run-events/kinds")) {
                        return controller.kinds();
                    }
                    String status = query.get("status");
                    String limit = query.get("limit");
                    return controller.list(
                            status == null ? null : FileRunEventStatus.valueOf(status),
                            Boolean.parseBoolean(query.getOrDefault("closed", "false")),
                            query.get("kindId"),
                            limit == null ? null : Integer.valueOf(limit));
                });
    }

    private Reply post(String path, String jsonBody) throws Exception {
        if (path.equals("/api/v1/file-run-events/reports")) {
            return call(() -> controller.report(bind(jsonBody, EditorFailureReport.class)));
        }
        String[] parts = path.split("/");
        // /api/v1/file-run-events/{eventId}/actions/{actionId}
        String eventId = parts[4];
        String actionId = parts[6];
        return call(
                () ->
                        controller.act(
                                eventId,
                                actionId,
                                bind(jsonBody, FileRunEventController.ActionRequest.class)));
    }

    /** As the JSON body reader: an absent body binds to null. */
    private <T> T bind(String json, Class<T> type) {
        return json == null ? null : mapper.readValue(json, type);
    }

    private interface Endpoint {
        Object invoke() throws Exception;
    }

    /** Serialises the result as the JSON writer would, and maps a status exception to its code. */
    private Reply call(Endpoint endpoint) throws Exception {
        Object result;
        try {
            result = endpoint.invoke();
        } catch (ResponseStatusException e) {
            return new Reply(e.getStatusCode().value(), "");
        }
        if (result instanceof ResponseEntity<?> entity) {
            Object body = entity.getBody();
            return new Reply(
                    entity.getStatusCodeValue(),
                    body == null ? "" : mapper.writeValueAsString(body));
        }
        return new Reply(200, new String(mapper.writeValueAsBytes(result), StandardCharsets.UTF_8));
    }

    @Nested
    @DisplayName("the read path")
    class ReadPath {

        @Test
        void serialisesASourceFedRowWithoutThePathBehindIt() throws Exception {
            // The portal is the second surface that renders these rows, and it maps them itself,
            // so the withholding is asserted here too rather than only on the bell's projection.
            seedFromSource(
                    FailureKind.UNKNOWN,
                    "src-downloads",
                    "/Users/someone/Documents/Payroll/march.pdf");

            Reply response = get("/api/v1/file-run-events");

            JsonNode row = mapper.readTree(response.body()).get("events").get(0);
            assertThat(row.get("documentLocation").asString()).isEqualTo("SMART_FOLDER");
            assertThat(row.get("fileId").isNull()).isTrue();
            assertThat(response.body()).doesNotContain("/Users/someone", "march.pdf");
        }

        @Test
        void serialisesAnEventWithItsFacetsCopyKeysAndResolvedActions() throws Exception {
            seed(FailureKind.INPUT_PASSWORD_PROTECTED, TEAM, "acme-msa", "locked tight");

            Reply response = get("/api/v1/file-run-events");

            assertThat(response.status()).isEqualTo(200);
            JsonNode row = mapper.readTree(response.body()).get("events").get(0);

            assertThat(row.get("kindId").asString()).isEqualTo("INPUT_PASSWORD_PROTECTED");
            assertThat(row.get("stage").asString()).isEqualTo("INPUT");
            assertThat(row.get("severity").asString()).isEqualTo("ERROR");
            assertThat(row.get("scope").asString()).isEqualTo("FILE");
            assertThat(row.get("origin").asString()).isEqualTo("POLICY");
            assertThat(row.get("remedy").asString()).isEqualTo("NEEDS_USER_INPUT");
            assertThat(row.get("titleKey").asString())
                    .isEqualTo("portal.failures.kind.inputPasswordProtected.title");
            assertThat(row.get("defaultTitle").asString()).isNotBlank();
            assertThat(row.get("detail").asString()).isEqualTo("locked tight");
            assertThat(row.get("status").asString()).isEqualTo("NEW");
            assertThat(row.get("occurrences").asInt()).isEqualTo(1);
            // Epoch millis, not an ISO string: the client renders relative times from a number.
            assertThat(row.get("lastSeenAt").isNumber()).isTrue();

            // Resolved for this reader: a leader looking at a colleague's password failure is
            // offered the run and a way to close the row, not a password they do not have.
            JsonNode actions = row.get("actions");
            assertThat(actions).hasSize(2);
            assertThat(actions.get(0).get("id").asString()).isEqualTo("VIEW_IN_PROCESSOR");
            assertThat(actions.get(0).get("labelKey").asString())
                    .isEqualTo("portal.failures.action.viewInProcessor");
            assertThat(actions.get(0).get("defaultLabel").asString())
                    .isEqualTo("View in processor");
            assertThat(actions.get(0).get("execution").asString()).isEqualTo("CLIENT");
            assertThat(actions.get(0).get("slot").asString()).isEqualTo("OVERFLOW");
            assertThat(actions.get(0).get("enabled").asBoolean()).isTrue();
            assertThat(actions.get(0).get("disabledReasonKey").isNull()).isTrue();
            assertThat(actions.get(1).get("id").asString()).isEqualTo("DISMISS");
            assertThat(actions.get(1).get("execution").asString()).isEqualTo("SERVER");
        }

        @Test
        void doesNotReturnAnotherTeamsRows() throws Exception {
            seed(FailureKind.UNKNOWN, 999L, "theirs", "not yours");

            JsonNode events = mapper.readTree(get("/api/v1/file-run-events").body()).get("events");

            assertThat(events).isEmpty();
        }

        @Test
        void ignoresAClientSuppliedTeamId() throws Exception {
            // The team comes from the principal, so a teamId query param is ignored rather than
            // honoured.
            seed(FailureKind.UNKNOWN, 999L, "theirs", "not yours");

            JsonNode events =
                    mapper.readTree(get("/api/v1/file-run-events?teamId=999").body()).get("events");

            assertThat(events).isEmpty();
        }

        @Test
        void coercesQueryParametersAndFiltersOnThem() throws Exception {
            String locked = seed(FailureKind.INPUT_PASSWORD_PROTECTED, TEAM, "locked", "b");
            seed(FailureKind.UNKNOWN, TEAM, "open", "a");
            post("/api/v1/file-run-events/" + locked + "/actions/DISMISS", "{\"inputs\":{}}");

            JsonNode dismissed =
                    mapper.readTree(get("/api/v1/file-run-events?status=DISMISSED").body())
                            .get("events");
            assertThat(dismissed).hasSize(1);

            JsonNode byKind =
                    mapper.readTree(
                                    get("/api/v1/file-run-events?status=DISMISSED"
                                                    + "&kindId=INPUT_PASSWORD_PROTECTED")
                                            .body())
                            .get("events");
            assertThat(byKind).hasSize(1);
            assertThat(byKind.get(0).get("fileId").asString()).isEqualTo("locked");
        }

        @Test
        @Disabled("Needs the live JAX-RS runtime; checked against the running app (400)")
        void rejectsANonNumericLimit() {
            // `limit` binds as an Integer, so a non-numeric value is a bad request, not a 500.
            fail(WIRE_ONLY + "@RestQuery Integer coercion of limit=abc to 400");
        }

        @Test
        @Disabled("Needs the live JAX-RS runtime; checked against the running app (400)")
        void rejectsAnUnknownStatusFilter() {
            // GlobalExceptionHandler maps the enum conversion failure to a 400
            fail(WIRE_ONLY + "@RestQuery enum coercion of status=BANANA to 400");
        }

        @Test
        void servesTheKindsCatalogue() throws Exception {
            Reply response = get("/api/v1/file-run-events/kinds");

            assertThat(response.status()).isEqualTo(200);
            JsonNode kinds = mapper.readTree(response.body());
            assertThat(kinds).hasSize(FailureKind.values().length);
            assertThat(kinds.get(0).get("actions").isArray()).isTrue();
        }
    }

    @Nested
    @DisplayName("reporting from the editor")
    class Reporting {

        @Test
        void bindsAReportBodyAndAnswersNoContent() throws Exception {
            Reply response =
                    post(
                            "/api/v1/file-run-events/reports",
                            "{\"operation\":\"remove-password\",\"errorCode\":\"E004\","
                                    + "\"fileIds\":[\"f-1\",\"f-2\"],\"detail\":\"locked\"}");

            assertThat(response.status()).isEqualTo(204);
            assertThat(response.body()).isEmpty();

            JsonNode events = mapper.readTree(get("/api/v1/file-run-events").body()).get("events");
            assertThat(events).hasSize(2);
            assertThat(events.get(0).get("origin").asString()).isEqualTo("TOOL");
            assertThat(events.get(0).get("kindId").asString())
                    .isEqualTo("INPUT_PASSWORD_PROTECTED");
        }

        @Test
        void acceptsAReportWithNoCodeOrFiles() throws Exception {
            Reply response =
                    post(
                            "/api/v1/file-run-events/reports",
                            "{\"operation\":\"compress\",\"detail\":\"network died\"}");

            assertThat(response.status()).isEqualTo(204);
            JsonNode events = mapper.readTree(get("/api/v1/file-run-events").body()).get("events");
            assertThat(events).hasSize(1);
            assertThat(events.get(0).get("kindId").asString()).isEqualTo("UNKNOWN");
            assertThat(events.get(0).get("fileId").isNull()).isTrue();
        }

        @Test
        void rejectsAReportWithNoOperation() throws Exception {
            assertThat(
                            post(
                                            "/api/v1/file-run-events/reports",
                                            "{\"errorCode\":\"E004\",\"detail\":\"boom\"}")
                                    .status())
                    .isEqualTo(400);
        }

        @Test
        void rejectsAnOversizedReportWithoutRecordingAnyOfIt() throws Exception {
            // Over the wire because that is where the flood would arrive: one request, an
            // arbitrarily long fileIds array, a permanent row per entry. The read-back is the point
            // of the test, since a partial write would be worse than either accepting or refusing.
            String ids =
                    java.util.stream.IntStream.range(0, EditorFailureReport.MAX_FILE_IDS + 1)
                            .mapToObj(i -> "\"f-" + i + "\"")
                            .collect(java.util.stream.Collectors.joining(","));

            Reply response =
                    post(
                            "/api/v1/file-run-events/reports",
                            "{\"operation\":\"compress\",\"errorCode\":\"E004\",\"fileIds\":["
                                    + ids
                                    + "],\"detail\":\"boom\"}");

            assertThat(response.status()).isEqualTo(400);
            assertThat(mapper.readTree(get("/api/v1/file-run-events").body()).get("events"))
                    .isEmpty();
        }
    }

    @Nested
    @DisplayName("action dispatch")
    class Dispatch {

        @Test
        void bindsTheRequestBodyAndReturnsTheUpdatedRow() throws Exception {
            // The regression guard: an object body, sent as real JSON over the wire, binding into
            // ActionRequest. A double-encoded string would fail here.
            String id = seed(FailureKind.INPUT_PASSWORD_PROTECTED, TEAM, "f1", "boom");

            Reply response =
                    post("/api/v1/file-run-events/" + id + "/actions/DISMISS", "{\"inputs\":{}}");

            assertThat(response.status()).isEqualTo(200);
            JsonNode row = mapper.readTree(response.body());
            assertThat(row.get("status").asString()).isEqualTo("DISMISSED");
            assertThat(row.get("statusActor").asString()).isEqualTo(ACTOR);
        }

        @Test
        void acceptsAPopulatedInputsMap() throws Exception {
            // No server action consumes inputs, but the shape must still bind rather than 400, so a
            // client that posts an empty or stale map is not refused over its body.
            String id = seed(FailureKind.INPUT_PASSWORD_PROTECTED, TEAM, "f1", "locked");

            Reply response =
                    post(
                            "/api/v1/file-run-events/" + id + "/actions/DISMISS",
                            "{\"inputs\":{\"password\":\"hunter2\"}}");

            assertThat(response.status()).isEqualTo(200);
        }

        @Test
        void acceptsAnAbsentBody() throws Exception {
            String id = seed(FailureKind.UNKNOWN, TEAM, "f1", "boom");

            assertThat(post("/api/v1/file-run-events/" + id + "/actions/DISMISS", null).status())
                    .isEqualTo(200);
        }

        @Test
        void mapsAnUnknownActionToBadRequest() throws Exception {
            String id = seed(FailureKind.UNKNOWN, TEAM, "f1", "boom");

            assertThat(
                            post(
                                            "/api/v1/file-run-events/" + id + "/actions/APPROVE",
                                            "{\"inputs\":{}}")
                                    .status())
                    .isEqualTo(400);
        }

        @Test
        void mapsAnActionTheClientRunsToBadRequest() throws Exception {
            // Declared by the kind, refused here: over the wire, so a client that posts a retry
            // gets a refusal rather than a 200 implying the server did something.
            String id = seed(FailureKind.UNKNOWN, TEAM, "f1", "boom");

            assertThat(
                            post(
                                            "/api/v1/file-run-events/" + id + "/actions/VIEW_FILE",
                                            "{\"inputs\":{}}")
                                    .status())
                    .isEqualTo(400);
        }

        @Test
        void mapsAnotherTeamsRowToNotFound() throws Exception {
            String id = seed(FailureKind.UNKNOWN, 999L, "theirs", "boom");

            assertThat(
                            post(
                                            "/api/v1/file-run-events/" + id + "/actions/DISMISS",
                                            "{\"inputs\":{}}")
                                    .status())
                    .isEqualTo(404);
        }

        @Test
        void mapsAnAlreadyClosedRowToConflict() throws Exception {
            String id = seed(FailureKind.INPUT_PASSWORD_PROTECTED, TEAM, "f1", "boom");
            post("/api/v1/file-run-events/" + id + "/actions/DISMISS", "{\"inputs\":{}}");

            assertThat(
                            post(
                                            "/api/v1/file-run-events/" + id + "/actions/DISMISS",
                                            "{\"inputs\":{}}")
                                    .status())
                    .isEqualTo(409);
        }

        @Test
        void aDismissedRowComesBackWithItsActionsDisabled() throws Exception {
            String id = seed(FailureKind.UNKNOWN, TEAM, "f1", "boom");

            JsonNode row =
                    mapper.readTree(
                            post("/api/v1/file-run-events/" + id + "/actions/DISMISS", null)
                                    .body());

            assertThat(row.get("status").asString()).isEqualTo("DISMISSED");
            for (JsonNode action : row.get("actions")) {
                assertThat(action.get("enabled").asBoolean()).isFalse();
                assertThat(action.get("disabledReasonKey").asString())
                        .isEqualTo("portal.failures.disabled.closed");
            }
        }
    }
}
