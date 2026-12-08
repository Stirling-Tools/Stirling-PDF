package stirling.software.proprietary.mcp.tools;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static stirling.software.proprietary.testsupport.TestMocks.stubAvailable;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import jakarta.enterprise.inject.Instance;

import stirling.software.common.io.ByteArrayResource;
import stirling.software.common.io.Resource;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.InternalApiClient;
import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.MultiValueMap;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.mcp.McpAutomations;
import stirling.software.proprietary.mcp.McpCallContext;
import stirling.software.proprietary.mcp.catalog.McpToolCatalog;
import stirling.software.proprietary.mcp.catalog.OperationCategory;
import stirling.software.proprietary.mcp.catalog.OperationMeta;
import stirling.software.proprietary.mcp.files.McpFileUrlFetcher;
import stirling.software.proprietary.mcp.files.McpFiles;
import stirling.software.proprietary.policy.controller.PolicyController;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.PipelineStep;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

class McpPipelineTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private final McpCallContext context =
            new McpCallContext("alice", Set.of("mcp.tools.read", "mcp.tools.write"), true);
    private final User alice = new User();
    private final InternalApiClient api = mock(InternalApiClient.class);
    private final McpFiles files = mock(McpFiles.class);
    private final McpToolCatalog catalog = mock(McpToolCatalog.class);
    private final PolicyController policies = mock(PolicyController.class);
    private final UserRepository userRepository = mock(UserRepository.class);
    private final ApplicationProperties props = new ApplicationProperties();
    private final McpOperationExecutor executor =
            new McpOperationExecutor(mapper, api, files, mock(McpFileUrlFetcher.class), null, null);
    private final McpAutomations automations =
            new McpAutomations(
                    mapper,
                    props,
                    provider(catalog),
                    provider(policies),
                    provider(userRepository),
                    provider(null),
                    provider(null),
                    provider(null),
                    provider(null),
                    provider(null),
                    provider(null),
                    new stirling.software.proprietary.testsupport.MockEnvironment());

    @BeforeEach
    void setUp() throws Exception {
        when(files.user(any())).thenReturn(alice);
        alice.setUsername("alice");
        when(userRepository.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(alice));
        when(files.save(
                        eq(alice),
                        any(Resource.class),
                        anyString(),
                        anyString(),
                        anyLong(),
                        eq(true)))
                .thenReturn(
                        new McpFiles.Saved(
                                "9", "out.pdf", "application/pdf", 3, null, null, false, null));
        when(catalog.findByOperationId(anyString())).thenReturn(Optional.empty());
        when(catalog.findByEndpointPath(anyString())).thenReturn(Optional.empty());
        for (OperationMeta op :
                List.of(
                        op("repair", OperationCategory.MISC, "/api/v1/misc/repair"),
                        op("compress-pdf", OperationCategory.MISC, "/api/v1/misc/compress-pdf"),
                        op(
                                "get-info-on-pdf",
                                OperationCategory.SECURITY,
                                "/api/v1/security/get-info-on-pdf"),
                        op(
                                "update-metadata",
                                OperationCategory.MISC,
                                "/api/v1/misc/update-metadata"),
                        op("summarise", OperationCategory.AI, null))) {
            when(catalog.findByOperationId(op.id())).thenReturn(Optional.of(op));
            if (op.endpointPath() != null) {
                when(catalog.findByEndpointPath(op.endpointPath())).thenReturn(Optional.of(op));
            }
        }
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void eachStepFeedsTheNextAndOnlyTheLastIsStored() throws Exception {
        when(api.post(eq("/api/v1/misc/repair"), any())).thenReturn(pdf("REPAIRED"));
        when(api.post(eq("/api/v1/misc/compress-pdf"), any())).thenReturn(pdf("SMALL"));

        ObjectNode result = run(steps("repair", "compress-pdf"));

        assertFalse(result.path("isError").asBoolean(false), result.toString());
        ArgumentCaptor<MultiValueMap> second = ArgumentCaptor.forClass(MultiValueMap.class);
        verify(api).post(eq("/api/v1/misc/compress-pdf"), second.capture());
        Resource fed = (Resource) second.getValue().getFirst("fileInput");
        assertEquals("REPAIRED", new String(fed.getContentAsByteArray(), StandardCharsets.UTF_8));
        verify(files)
                .save(
                        eq(alice),
                        any(Resource.class),
                        anyString(),
                        anyString(),
                        anyLong(),
                        eq(true));
        assertTrue(text(result).startsWith("Ran 2 steps: repair > compress-pdf."));
        assertEquals("9", result.at("/structuredContent/fileId").asText());
    }

    @Test
    void aReportInTheMiddleStopsThePipelineAndSaysWhy() throws Exception {
        HttpHeaders json = new HttpHeaders();
        json.setContentType(MediaType.APPLICATION_JSON);
        when(api.post(eq("/api/v1/security/get-info-on-pdf"), any()))
                .thenReturn(
                        ResponseEntity.ok()
                                .headers(json)
                                .body(new ByteArrayResource("{}".getBytes())));

        ObjectNode result = run(steps("get-info-on-pdf", "compress-pdf"));

        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(text(result).contains("Step 1 of 2 (get-info-on-pdf)"));
        assertTrue(text(result).contains("last step"));
        verify(api, never()).post(eq("/api/v1/misc/compress-pdf"), any());
    }

    @Test
    void unknownStepsAreRefusedBeforeAnythingRuns() {
        assertThrows(
                McpAutomations.AutomationException.class,
                () -> automations.parseSteps(steps("repair", "blocked-op"), context));
    }

    @Test
    void aiStepsRunInPipelinesNowThatTheyAreBilledJavaEndpoints() throws Exception {
        List<McpPipelineStep> steps = automations.parseSteps(steps("summarise"), context);

        assertEquals("summarise", steps.get(0).meta().id());
    }

    @Test
    void stepCountIsCapped() {
        props.getMcp().setMaxPipelineSteps(2);
        assertThrows(
                McpAutomations.AutomationException.class,
                () -> automations.parseSteps(steps("repair", "repair", "repair"), context));
    }

    @Test
    void missingScopeIsRefused() {
        McpCallContext readOnly = new McpCallContext("alice", Set.of("mcp.tools.read"), true);
        assertThrows(
                McpAutomations.AutomationException.class,
                () -> automations.parseSteps(steps("repair"), readOnly));
    }

    @Test
    void savedAutomationsListWithStepIdsAndFlagWhatChatCannotRun() throws Exception {
        when(policies.listPolicies())
                .thenReturn(
                        List.of(
                                policy("p1", "Email ready", step("/api/v1/misc/compress-pdf")),
                                policy("p2", "Upload to S3", step("/api/v1/integration/s3"))));

        List<McpAutomations.Summary> list = automations.list("alice");

        assertEquals("compress-pdf", list.get(0).steps().get(0).operation());
        assertTrue(list.get(0).runnable());
        assertTrue(list.get(0).active());
        assertEquals("on demand only", list.get(0).runs());
        assertTrue(!list.get(1).runnable() && list.get(1).problem().contains("only runs inside"));
        assertEquals("s3", list.get(1).steps().get(0).operation());
    }

    @Test
    void schedulesReadAsWordsWithTheirNextRun() {
        java.util.Map<String, Object> weekly =
                java.util.Map.of(
                        "schedule",
                        java.util.Map.of(
                                "type",
                                "weekly",
                                "days",
                                List.of("THURSDAY", "MONDAY"),
                                "at",
                                "09:00"),
                        "zone",
                        "Europe/London");

        assertEquals(
                "weekly on MONDAY, THURSDAY at 09:00 Europe/London",
                automations.describeSchedule(weekly));
        assertEquals(
                "every 2 hours",
                automations.describeSchedule(
                        java.util.Map.of(
                                "schedule",
                                java.util.Map.of("type", "every", "count", 2, "unit", "HOURS"))));
        assertTrue(automations.nextRun(weekly).isAfter(java.time.ZonedDateTime.now()));
    }

    @Test
    void runningASavedAutomationUsesItsSteps() throws Exception {
        when(policies.accessiblePolicyForRun("p1"))
                .thenReturn(
                        Optional.of(
                                policy("p1", "Email ready", step("/api/v1/misc/compress-pdf"))));

        List<McpPipelineStep> steps = automations.stepsOf("alice", "p1");

        assertEquals("compress-pdf", steps.get(0).meta().id());
        assertThrows(
                McpAutomations.AutomationException.class,
                () -> automations.stepsOf("alice", "someone-elses"));
    }

    @Test
    void savingStoresEndpointStepsAsAnOnDemandInlineAutomation() throws Exception {
        when(policies.savePolicy(any()))
                .thenAnswer(
                        i -> {
                            Policy p = i.getArgument(0);
                            return ResponseEntity.ok(
                                    new Policy(
                                            "new-id",
                                            p.name(),
                                            "alice",
                                            p.enabled(),
                                            p.inputs(),
                                            p.steps(),
                                            p.output(),
                                            p.outputIds(),
                                            1L));
                        });

        String id =
                automations
                        .save(
                                "alice",
                                draft(null, "Email ready", steps("repair"), null, null, null))
                        .id();

        assertEquals("new-id", id);
        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        assertEquals("/api/v1/misc/repair", saved.getValue().steps().get(0).operation());
        assertTrue(saved.getValue().inputs().isEmpty(), "no trigger: runs on demand only");
        assertEquals(OutputSpec.inline().type(), saved.getValue().output().type());
    }

    @Test
    void nonAdminsAreToldTheyCanStillRunSteps() {
        when(policies.savePolicy(any()))
                .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "no"));

        McpAutomations.AutomationException e =
                assertThrows(
                        McpAutomations.AutomationException.class,
                        () ->
                                automations.save(
                                        "alice",
                                        draft(null, "x", steps("repair"), null, null, null)));
        assertTrue(e.getMessage().contains("stirling_run_pipeline"));
    }

    @Test
    void automationsCanBeTurnedOff() {
        props.getMcp().setAutomationsEnabled(false);
        ObjectNode result =
                new StirlingRunPipelineTool(mapper, automations, provider(executor))
                        .call(args(steps("repair")), context);
        assertTrue(result.path("isError").asBoolean(false));
    }

    @Test
    void anAutomationCanBeSetUpToRunByItselfWithATriggerAndDestination() throws Exception {
        stubSaveEcho();
        ObjectNode trigger = mapper.createObjectNode().put("type", "schedule");
        trigger.putObject("options").putObject("schedule").put("type", "daily").put("at", "09:00");

        automations.save(
                "alice", draft(null, "Nightly", steps("repair"), "inbox", trigger, "archive"));

        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        Policy policy = saved.getValue();
        assertEquals("inbox", policy.inputs().get(0).sourceId());
        assertEquals("schedule", policy.inputs().get(0).trigger().type());
        assertEquals(List.of("archive"), policy.outputIds());
    }

    @Test
    void triggerModeRunsTheAutomationAgainstItsSources() {
        Policy policy =
                new Policy(
                        "p1",
                        "Inbox cleanup",
                        "admin",
                        true,
                        List.of(
                                stirling.software.proprietary.policy.model.PipelineInput.manual(
                                        "inbox")),
                        List.of(step("/api/v1/misc/compress-pdf")),
                        OutputSpec.inline(),
                        List.of("archive"),
                        1L);
        when(policies.listPolicies()).thenReturn(List.of(policy));
        when(policies.trigger("p1"))
                .thenReturn(
                        stirling.software.common.web.ResponseEntity.ok(
                                new stirling.software.proprietary.policy.engine.SweepOutcome(
                                        List.of(), 3, 3, 0, 0, 0)));
        McpAutomationTrigger trigger =
                new McpAutomationTrigger(
                        mapper, automations, files, provider(null), provider(null));
        props.getSecurity().setEnableLogin(false);
        StirlingRunAutomationTool tool =
                new StirlingRunAutomationTool(mapper, automations, provider(trigger));
        ObjectNode ask = mapper.createObjectNode().put("automationId", "p1");

        String plan = text(tool.call(ask, context));
        ObjectNode result = tool.call(ask.deepCopy().put("confirmed", true), context);

        assertTrue(plan.startsWith("Not run yet."), plan);
        assertTrue(plan.contains("every new file in inbox"), plan);
        verify(policies).trigger("p1");
        assertEquals("automation", result.path("structuredContent").path("kind").asText());
        assertTrue(result.toString().contains("processed before"), result.toString());
    }

    @Test
    void anAutomationWithNoModeOrFileAsksHowToRunIt() {
        ObjectNode result =
                new StirlingRunPipelineTool(mapper, automations, provider(executor))
                        .call(mapper.createObjectNode().put("automationId", "p1"), context);

        assertTrue(result.path("isError").asBoolean(false));
        assertTrue(result.toString().contains("stirling_run_automation"), result.toString());
    }

    @Test
    void changingOnlyTheTriggerOrOnlyTheSourceKeepsTheOther() throws Exception {
        stubSaveEcho();
        ObjectNode daily = mapper.createObjectNode().put("type", "schedule");
        daily.putObject("options").putObject("schedule").put("type", "daily").put("at", "09:00");
        Policy existing =
                new Policy(
                        "p1",
                        "Nightly",
                        "admin",
                        true,
                        List.of(
                                new stirling.software.proprietary.policy.model.PipelineInput(
                                        "inbox",
                                        new stirling.software.proprietary.policy.model
                                                .TriggerConfig("webhook", java.util.Map.of()))),
                        List.of(step("/api/v1/misc/compress-pdf")),
                        OutputSpec.inline(),
                        List.of(),
                        1L);
        when(policies.listPolicies()).thenReturn(List.of(existing));
        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);

        automations.save("alice", draft("p1", null, null, null, daily, null));
        automations.save("alice", draft("p1", null, null, "archive", null, null));

        verify(policies, org.mockito.Mockito.times(2)).savePolicy(saved.capture());
        assertEquals("inbox", saved.getAllValues().get(0).inputs().get(0).sourceId());
        assertEquals("schedule", saved.getAllValues().get(0).inputs().get(0).trigger().type());
        assertEquals("archive", saved.getAllValues().get(1).inputs().get(0).sourceId());
        assertEquals("webhook", saved.getAllValues().get(1).inputs().get(0).trigger().type());
    }

    @Test
    void anExplicitNullTriggerStopsTheScheduleAndKeepsTheSource() throws Exception {
        stubSaveEcho();
        Policy scheduled =
                new Policy(
                        "p1",
                        "Nightly",
                        "admin",
                        true,
                        List.of(
                                new stirling.software.proprietary.policy.model.PipelineInput(
                                        "inbox",
                                        new stirling.software.proprietary.policy.model
                                                .TriggerConfig("schedule", java.util.Map.of()))),
                        List.of(step("/api/v1/misc/compress-pdf")),
                        OutputSpec.inline(),
                        List.of(),
                        1L);
        when(policies.listPolicies()).thenReturn(List.of(scheduled));

        automations.save(
                "alice",
                new McpAutomations.Draft("p1", null, null, null, mapper.nullNode(), null, null));

        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        assertEquals("inbox", saved.getValue().inputs().get(0).sourceId());
        assertNull(saved.getValue().inputs().get(0).trigger());
    }

    @Test
    void anExplicitNullTriggerTurnsAnEditorAutomationIntoOnDemand() throws Exception {
        stubSaveEcho();
        Policy onExport =
                new Policy(
                        "p1",
                        "Tidy exports",
                        "admin",
                        true,
                        List.of(),
                        List.of(step("/api/v1/misc/repair")),
                        OutputSpec.inline(),
                        List.of(),
                        1L,
                        new stirling.software.proprietary.policy.model.EditorConfig(
                                true, "export"));
        when(policies.listPolicies()).thenReturn(List.of(onExport));

        automations.save(
                "alice",
                new McpAutomations.Draft("p1", null, null, null, mapper.nullNode(), null, null));

        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        assertFalse(saved.getValue().editor().allowed());
        assertTrue(saved.getValue().inputs().isEmpty());
    }

    @Test
    void omittingTheTriggerKeepsAnEditorAutomationsSetting() throws Exception {
        stubSaveEcho();
        Policy onExport =
                new Policy(
                        "p1",
                        "Tidy exports",
                        "admin",
                        true,
                        List.of(),
                        List.of(step("/api/v1/misc/repair")),
                        OutputSpec.inline(),
                        List.of(),
                        1L,
                        new stirling.software.proprietary.policy.model.EditorConfig(
                                true, "export"));
        when(policies.listPolicies()).thenReturn(List.of(onExport));

        automations.save(
                "alice", new McpAutomations.Draft("p1", "Renamed", null, null, null, null, null));

        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        assertTrue(saved.getValue().editor().allowed());
        assertEquals("export", saved.getValue().editor().runOn());
    }

    @Test
    void aChatCannotStartOrRewireAnAutomationWithABlockedStep() {
        Policy fetcher = policy("p1", "Snapshot site", step("/api/v1/convert/url/pdf"));
        when(policies.accessiblePolicyForRun("p1")).thenReturn(Optional.of(fetcher));
        when(policies.listPolicies()).thenReturn(List.of(fetcher));
        when(catalog.refusedOperationAt("/api/v1/convert/url/pdf"))
                .thenReturn(Optional.of("url-to-pdf"));

        McpAutomations.AutomationException run =
                assertThrows(
                        McpAutomations.AutomationException.class,
                        () -> automations.trigger("alice", "p1", List.of()));
        ObjectNode trigger = mapper.createObjectNode().put("type", "schedule");
        trigger.putObject("options").putObject("schedule").put("type", "daily").put("at", "09:00");
        McpAutomations.AutomationException save =
                assertThrows(
                        McpAutomations.AutomationException.class,
                        () ->
                                automations.save(
                                        "alice",
                                        new McpAutomations.Draft(
                                                "p1", null, null, "inbox", trigger, null, true)));

        assertTrue(run.getMessage().contains("url-to-pdf"), run.getMessage());
        assertTrue(save.getMessage().contains("url-to-pdf"), save.getMessage());
        verify(policies, never()).trigger(any());
        verify(policies, never()).savePolicy(any());
    }

    @Test
    void aSplitIntoTooManyPartsSaysSoInsteadOfAGenericFailure() throws Exception {
        when(catalog.findByOperationId("split-pages"))
                .thenReturn(
                        Optional.of(
                                op(
                                        "split-pages",
                                        OperationCategory.PAGES,
                                        "/api/v1/general/split-pages")));
        String[] parts = new String[2 * (McpZipParts.MAX_PARTS + 1)];
        for (int i = 0; i < McpZipParts.MAX_PARTS + 1; i++) {
            parts[2 * i] = "p" + i + ".pdf";
            parts[2 * i + 1] = "PART";
        }
        when(api.post(eq("/api/v1/general/split-pages"), any())).thenReturn(zip(parts));

        ObjectNode result = run(steps("split-pages", "compress-pdf"));

        assertTrue(result.path("isError").asBoolean(false), result.toString());
        assertTrue(text(result).contains("more than 20 files"), text(result));
        verify(api, never()).post(eq("/api/v1/misc/compress-pdf"), any());
    }

    @Test
    void aTestRunOfASavedAutomationUsesItsStoredPasswordNotTheMaskedOne() throws Exception {
        PipelineStep stored =
                new PipelineStep(
                        "/api/v1/misc/compress-pdf", java.util.Map.of("password", "s3cret"));
        PipelineStep masked =
                new PipelineStep(
                        "/api/v1/misc/compress-pdf", java.util.Map.of("password", "********"));
        when(policies.listPolicies()).thenReturn(List.of(policy("p1", "Lock", masked)));
        when(policies.accessiblePolicyForRun("p1"))
                .thenReturn(Optional.of(policy("p1", "Lock", stored)));

        List<McpPipelineStep> steps = automations.stepsOf("alice", "p1");

        assertEquals("s3cret", steps.get(0).parameters().path("password").asText());
    }

    @Test
    void aSavedMetadataStepKeepsTheFieldsItLeavesOut() throws Exception {
        stubSaveEcho();

        automations.save(
                "alice", draft(null, "Tag author", steps("update-metadata"), null, null, null));

        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        assertEquals(
                true,
                saved.getValue().steps().get(0).parameters().get(McpMetadataKeep.KEEP_OMITTED));
    }

    @Test
    void aTriggerWithoutATypeIsRefusedInsteadOfSavedAsOnDemand() {
        ObjectNode noType = mapper.createObjectNode();
        noType.putObject("options");
        assertThrows(
                McpAutomations.AutomationException.class,
                () ->
                        automations.save(
                                "alice", draft(null, "x", steps("repair"), "inbox", noType, null)));
    }

    @Test
    void editorAutomationsAreStoredAsTheEditorSettingNotASource() throws Exception {
        stubSaveEcho();
        ObjectNode onExport = mapper.createObjectNode().put("type", "export");

        automations.save(
                "alice", draft(null, "Tidy exports", steps("repair"), "editor", onExport, null));

        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        assertTrue(saved.getValue().inputs().isEmpty());
        assertTrue(saved.getValue().editor().allowed());
        assertEquals("export", saved.getValue().editor().runOn());
        assertTrue(saved.getValue().outputIds().isEmpty());
    }

    @Test
    void theTriggerSchemaAcceptsNullSoAScheduleCanBeRemoved() {
        JsonNode type =
                new StirlingSaveAutomationTool(mapper, automations)
                        .inputSchema()
                        .path("properties")
                        .path("trigger")
                        .path("type");

        assertTrue(type.isArray(), type.toString());
        assertEquals(
                List.of("object", "null"), List.of(type.get(0).asText(), type.get(1).asText()));
    }

    @Test
    void savingConfirmsWhenItRunsAndWhatTheUserMustKnow() {
        stubSaveEcho();
        ObjectNode args = mapper.createObjectNode().put("name", "Morning").put("sourceId", "inbox");
        args.set("steps", steps("repair"));
        ObjectNode trigger = args.putObject("trigger").put("type", "schedule");
        trigger.putObject("options").putObject("schedule").put("type", "daily").put("at", "09:00");

        String reply =
                text(new StirlingSaveAutomationTool(mapper, automations).call(args, context));

        assertTrue(reply.contains("runs daily at 09:00 UTC from inbox"), reply);
        assertTrue(reply.contains("Next run:"), reply);
        assertTrue(reply.contains("no destination"), reply);
        assertTrue(reply.contains("Pipelines page can't show this kind of schedule"), reply);
    }

    @Test
    void aTriggerWithoutASourceIsRefused() {
        ObjectNode trigger = mapper.createObjectNode().put("type", "schedule");
        assertThrows(
                McpAutomations.AutomationException.class,
                () ->
                        automations.save(
                                "alice", draft(null, "x", steps("repair"), null, trigger, null)));
    }

    @Test
    void updatingKeepsWhatWasNotChanged() throws Exception {
        stubSaveEcho();
        Policy existing =
                new Policy(
                        "p1",
                        "Old",
                        "admin",
                        true,
                        List.of(
                                stirling.software.proprietary.policy.model.PipelineInput.manual(
                                        "inbox")),
                        List.of(step("/api/v1/misc/compress-pdf")),
                        OutputSpec.inline(),
                        List.of("archive"),
                        1L);
        when(policies.listPolicies()).thenReturn(List.of(existing));

        automations.save("alice", draft("p1", "Renamed", null, null, null, ""));

        ArgumentCaptor<Policy> saved = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(saved.capture());
        assertEquals("p1", saved.getValue().id());
        assertEquals("Renamed", saved.getValue().name());
        assertEquals("/api/v1/misc/compress-pdf", saved.getValue().steps().get(0).operation());
        assertEquals("inbox", saved.getValue().inputs().get(0).sourceId());
        assertTrue(saved.getValue().outputIds().isEmpty(), "'' clears the destination");
    }

    private void stubSaveEcho() {
        when(policies.savePolicy(any()))
                .thenAnswer(
                        i -> {
                            Policy p = i.getArgument(0);
                            return ResponseEntity.ok(
                                    new Policy(
                                            p.id() == null ? "new-id" : p.id(),
                                            p.name(),
                                            "alice",
                                            p.enabled(),
                                            p.inputs(),
                                            p.steps(),
                                            p.output(),
                                            p.outputIds(),
                                            1L));
                        });
    }

    private McpAutomations.Draft draft(
            String id,
            String name,
            ArrayNode steps,
            String sourceId,
            ObjectNode trigger,
            String destinationId)
            throws McpAutomations.AutomationException {
        return new McpAutomations.Draft(
                id,
                name,
                steps == null ? null : automations.parseSteps(steps, context),
                sourceId,
                trigger,
                destinationId,
                null);
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void aSplitInTheMiddleCarriesEachPieceThroughTheRestOfThePipeline() throws Exception {
        when(catalog.findByOperationId("split-pages"))
                .thenReturn(
                        Optional.of(
                                op(
                                        "split-pages",
                                        OperationCategory.PAGES,
                                        "/api/v1/general/split-pages")));
        when(api.post(eq("/api/v1/general/split-pages"), any()))
                .thenReturn(zip("a.pdf", "PART-A", "b.pdf", "PART-B"));
        when(api.post(eq("/api/v1/misc/compress-pdf"), any()))
                .thenReturn(pdf("SMALL"), pdf("SMALL"));
        when(files.save(eq(alice), any(byte[].class), anyString(), anyString(), eq(true)))
                .thenAnswer(
                        i ->
                                new McpFiles.Saved(
                                        "id-" + i.getArgument(2),
                                        i.getArgument(2),
                                        "application/pdf",
                                        5,
                                        null,
                                        null,
                                        false,
                                        null));

        ObjectNode result = run(steps("split-pages", "compress-pdf"));

        assertFalse(result.path("isError").asBoolean(false), result.toString());
        verify(api, org.mockito.Mockito.times(2))
                .post(eq("/api/v1/misc/compress-pdf"), any(MultiValueMap.class));
        assertEquals(2, result.path("structuredContent").path("files").size());
        assertTrue(text(result).contains("It made 2 files"), text(result));
    }

    @Test
    void aStepResultOverTheCarryLimitStopsThePipeline() throws Exception {
        when(files.maxPipelineCarryBytes()).thenReturn(4L);
        when(api.post(eq("/api/v1/misc/repair"), any())).thenReturn(pdf("REPAIRED"));

        ObjectNode result = run(steps("repair", "compress-pdf"));

        assertTrue(result.path("isError").asBoolean(false), result.toString());
        assertTrue(text(result).contains("Step 1 of 2 (repair)"), text(result));
        assertTrue(text(result).contains("mcp.maxPipelineCarryBytes"), text(result));
        verify(api, never()).post(eq("/api/v1/misc/compress-pdf"), any());
    }

    @Test
    void splitPartsCountTowardTheCarryLimit() throws Exception {
        when(catalog.findByOperationId("split-pages"))
                .thenReturn(
                        Optional.of(
                                op(
                                        "split-pages",
                                        OperationCategory.PAGES,
                                        "/api/v1/general/split-pages")));
        when(api.post(eq("/api/v1/general/split-pages"), any()))
                .thenReturn(zip("a.pdf", "PART-A".repeat(40), "b.pdf", "PART-B".repeat(40)));
        // The ZIP itself fits, its unpacked parts do not.
        when(files.maxPipelineCarryBytes()).thenReturn(400L);

        ObjectNode result = run(steps("split-pages", "compress-pdf"));

        assertTrue(result.path("isError").asBoolean(false), result.toString());
        assertTrue(text(result).contains("mcp.maxPipelineCarryBytes"), text(result));
        verify(api, never()).post(eq("/api/v1/misc/compress-pdf"), any());
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void anEpubIsCarriedToTheNextStepAsOneDocument() throws Exception {
        for (OperationMeta operation :
                List.of(
                        op("pdf-to-epub", OperationCategory.CONVERT, "/api/v1/convert/pdf/epub"),
                        op(
                                "ebook-to-pdf",
                                OperationCategory.CONVERT,
                                "/api/v1/convert/ebook/pdf"))) {
            when(catalog.findByOperationId(operation.id())).thenReturn(Optional.of(operation));
        }
        byte[] epub =
                zip("mimetype", "application/epub+zip", "OEBPS/chapter.xhtml", "chapter")
                        .getBody()
                        .getContentAsByteArray();
        Resource body =
                new ByteArrayResource(epub) {
                    @Override
                    public String getFilename() {
                        return "book.epub";
                    }
                };
        when(api.post(eq("/api/v1/convert/pdf/epub"), any()))
                .thenReturn(
                        ResponseEntity.ok()
                                .contentType(MediaType.parseMediaType("application/epub+zip"))
                                .body(body));
        when(api.post(eq("/api/v1/convert/ebook/pdf"), any())).thenReturn(pdf("PDF"));

        ObjectNode result = run(steps("pdf-to-epub", "ebook-to-pdf"));

        assertFalse(result.path("isError").asBoolean(false), result.toString());
        ArgumentCaptor<MultiValueMap> converted = ArgumentCaptor.forClass(MultiValueMap.class);
        verify(api).post(eq("/api/v1/convert/ebook/pdf"), converted.capture());
        Resource input = (Resource) converted.getValue().getFirst("fileInput");
        assertEquals(List.of(input), converted.getValue().get("fileInput"));
        assertEquals("book.epub", input.getFilename());
        assertArrayEquals(epub, input.getContentAsByteArray());
    }

    private static ResponseEntity<Resource> zip(String... namesAndContents) throws Exception {
        java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
        try (java.util.zip.ZipOutputStream out = new java.util.zip.ZipOutputStream(bytes)) {
            for (int i = 0; i < namesAndContents.length; i += 2) {
                out.putNextEntry(new java.util.zip.ZipEntry(namesAndContents[i]));
                out.write(namesAndContents[i + 1].getBytes(StandardCharsets.UTF_8));
                out.closeEntry();
            }
        }
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("application/zip"));
        Resource body =
                new ByteArrayResource(bytes.toByteArray()) {
                    @Override
                    public String getFilename() {
                        return "split.zip";
                    }
                };
        return ResponseEntity.ok().headers(headers).body(body);
    }

    private ObjectNode run(ArrayNode steps) throws Exception {
        return executor.executePipeline(
                automations.parseSteps(steps, context), args(steps), context);
    }

    private ObjectNode args(ArrayNode steps) {
        ObjectNode args = mapper.createObjectNode();
        args.set("steps", steps);
        args.put("file", Base64.getEncoder().encodeToString("IN".getBytes(StandardCharsets.UTF_8)));
        return args;
    }

    private ArrayNode steps(String... ids) {
        ArrayNode steps = mapper.createArrayNode();
        for (String id : ids) {
            steps.addObject().put("operation", id).putObject("parameters");
        }
        return steps;
    }

    private static OperationMeta op(String id, OperationCategory category, String path) {
        return new OperationMeta(
                id,
                category,
                id,
                new ObjectMapper().createObjectNode(),
                "mcp.tools.write",
                OperationMeta.Target.JAVA_ENDPOINT,
                path,
                null);
    }

    private static PipelineStep step(String path) {
        return new PipelineStep(path, java.util.Map.of());
    }

    private static Policy policy(String id, String name, PipelineStep step) {
        return new Policy(
                id,
                name,
                "admin",
                true,
                List.of(),
                List.of(step),
                OutputSpec.inline(),
                List.of(),
                1L);
    }

    private static ResponseEntity<Resource> pdf(String content) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        Resource body =
                new ByteArrayResource(content.getBytes(StandardCharsets.UTF_8)) {
                    @Override
                    public String getFilename() {
                        return "out.pdf";
                    }
                };
        return ResponseEntity.ok().headers(headers).body(body);
    }

    private static String text(ObjectNode result) {
        return result.get("content").get(0).get("text").asText();
    }

    @SuppressWarnings("unchecked")
    private static <T> Instance<T> provider(T bean) {
        Instance<T> provider = mock(Instance.class);
        stubAvailable(provider, bean);
        return provider;
    }

    private void redactionResponse(String matches) {
        var meta = op("auto-redact", OperationCategory.SECURITY, "/api/v1/security/auto-redact");
        when(catalog.findByOperationId(meta.id())).thenReturn(Optional.of(meta));
        var response = pdf("UNCHANGED");
        var headers = new HttpHeaders();
        headers.putAll(response.getHeaders());
        headers.set("X-Stirling-Redaction-Matches", matches);
        when(api.post(eq(meta.endpointPath()), any()))
                .thenReturn(ResponseEntity.ok().headers(headers).body(response.getBody()));
    }

    @Test
    void aFinalRedactionStepReportsThatNothingMatched() throws Exception {
        redactionResponse("0");
        ObjectNode result = run(steps("auto-redact"));
        assertFalse(result.path("isError").asBoolean(false), result.toString());
        assertTrue(text(result).contains("nothing was redacted"), text(result));
        assertEquals(0, result.at("/structuredContent/redaction/matches").asInt(-1));
        assertEquals(1, result.at("/structuredContent/warnings").size());
    }

    @Test
    void anIntermediateRedactionWarningSurvivesFollowingSteps() throws Exception {
        redactionResponse("0");
        when(api.post(eq("/api/v1/misc/compress-pdf"), any())).thenReturn(pdf("SMALL"));
        ObjectNode result = run(steps("auto-redact", "compress-pdf"));
        assertFalse(result.path("isError").asBoolean(false), result.toString());
        assertTrue(text(result).contains("nothing was redacted"), text(result));
        assertEquals(0, result.at("/structuredContent/stepReports/0/redaction/matches").asInt(-1));
        assertEquals(
                "auto-redact", result.at("/structuredContent/stepReports/0/operation").asText());
    }

    @Test
    void anIntermediateAccessibilityWarningSurvivesFollowingSteps() throws Exception {
        var meta = op("pdf-to-ua", OperationCategory.CONVERT, "/api/v1/convert/pdf/pdfua");
        when(catalog.findByOperationId(meta.id())).thenReturn(Optional.of(meta));
        var response = pdf("TAGGED");
        var headers = new HttpHeaders();
        headers.putAll(response.getHeaders());
        headers.set(McpResultNotes.UA_DECLARED, "false");
        headers.set(McpResultNotes.UA_FAILURES, "2");
        headers.set(McpResultNotes.UA_ALT_NEEDED, "3");
        when(api.post(eq(meta.endpointPath()), any()))
                .thenReturn(ResponseEntity.ok().headers(headers).body(response.getBody()));
        when(api.post(eq("/api/v1/misc/compress-pdf"), any())).thenReturn(pdf("SMALL"));
        ObjectNode result = run(steps("pdf-to-ua", "compress-pdf"));
        assertTrue(text(result).contains("3 figure(s) need alt text"), text(result));
        assertFalse(result.at("/structuredContent/stepReports/0/report/declared").asBoolean(true));
    }

    @Test
    void eachFanOutResultKeepsItsRedactionCountAndWarning() throws Exception {
        redactionResponse("0");
        when(catalog.findByOperationId("split-pages"))
                .thenReturn(
                        Optional.of(
                                op(
                                        "split-pages",
                                        OperationCategory.PAGES,
                                        "/api/v1/general/split-pages")));
        when(api.post(eq("/api/v1/general/split-pages"), any()))
                .thenReturn(zip("a.pdf", "PART-A", "b.pdf", "PART-B"));
        when(files.save(eq(alice), any(byte[].class), anyString(), anyString(), eq(true)))
                .thenAnswer(
                        i ->
                                new McpFiles.Saved(
                                        "id-" + i.getArgument(2),
                                        i.getArgument(2),
                                        "application/pdf",
                                        9,
                                        null,
                                        null,
                                        false,
                                        null));
        ObjectNode result = run(steps("split-pages", "auto-redact"));
        assertFalse(result.path("isError").asBoolean(false), result.toString());
        assertEquals(2, result.at("/structuredContent/stepReports").size());
        assertEquals(2, result.at("/structuredContent/warnings").size());
        assertEquals("a.pdf", result.at("/structuredContent/stepReports/0/input").asText());
        assertEquals("b.pdf", result.at("/structuredContent/stepReports/1/input").asText());
    }

    @Test
    void savingUsesTheSameEnumSpellingAsTheChatTest() throws Exception {
        stubSaveEcho();
        ObjectNode schema = mapper.createObjectNode();
        schema.putObject("properties")
                .putObject("certType")
                .put("type", "string")
                .putArray("enum")
                .add("SERVER");
        OperationMeta meta =
                new OperationMeta(
                        "cert-sign",
                        OperationCategory.SECURITY,
                        "cert-sign",
                        schema,
                        "mcp.tools.write",
                        OperationMeta.Target.JAVA_ENDPOINT,
                        "/api/v1/security/cert-sign",
                        null);
        when(catalog.findByOperationId(meta.id())).thenReturn(Optional.of(meta));
        when(api.post(eq(meta.endpointPath()), any())).thenReturn(pdf("SIGNED"));
        var steps = steps("cert-sign");
        ((ObjectNode) steps.get(0).get("parameters")).put("certType", "server");
        ObjectNode chat = run(steps);
        assertFalse(chat.path("isError").asBoolean(false), chat.toString());
        @SuppressWarnings("rawtypes")
        ArgumentCaptor<MultiValueMap> sent = ArgumentCaptor.forClass(MultiValueMap.class);
        verify(api).post(eq(meta.endpointPath()), sent.capture());
        assertEquals("SERVER", sent.getValue().getFirst("certType"));
        ObjectNode args = mapper.createObjectNode().put("name", "Sign documents");
        args.set("steps", steps);
        ObjectNode saved = new StirlingSaveAutomationTool(mapper, automations).call(args, context);
        assertFalse(saved.path("isError").asBoolean(false), saved.toString());
        ArgumentCaptor<Policy> policy = ArgumentCaptor.forClass(Policy.class);
        verify(policies).savePolicy(policy.capture());
        assertEquals("SERVER", policy.getValue().steps().getFirst().parameters().get("certType"));
    }

    @Test
    void pipelineScopeRefusalIsNotRetryable() {
        McpCallContext readOnly = new McpCallContext("alice", Set.of("mcp.tools.read"), true);
        ObjectNode result =
                new StirlingRunPipelineTool(mapper, automations, provider(executor))
                        .call(args(steps("repair")), readOnly);

        assertTrue(result.path("isError").asBoolean());
        assertEquals(
                "insufficient_scope",
                result.path("structuredContent").path("error").path("code").asText());
        assertFalse(
                result.path("structuredContent").path("error").path("retryable").asBoolean(true));
    }
}
