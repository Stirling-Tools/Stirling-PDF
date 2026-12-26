package stirling.software.proprietary.policy.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.File;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import stirling.software.common.cluster.JobStore;
import stirling.software.common.cluster.JobStoreEntry;
import stirling.software.common.cluster.inprocess.InProcessJobStore;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.job.JobResponse;
import stirling.software.common.model.job.ResultFile;
import stirling.software.common.model.tool.ToolDiagnostic;
import stirling.software.common.service.JobOwnershipService;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.proprietary.policy.config.PolicyAccessGuard;
import stirling.software.proprietary.policy.config.PolicyManagementAuthority;
import stirling.software.proprietary.policy.engine.PolicyRunHandle;
import stirling.software.proprietary.policy.engine.PolicyRunRegistry;
import stirling.software.proprietary.policy.engine.PolicyRunner;
import stirling.software.proprietary.policy.engine.PolicyValidator;
import stirling.software.proprietary.policy.engine.SweepKind;
import stirling.software.proprietary.policy.engine.SweepOutcome;
import stirling.software.proprietary.policy.ledger.ProcessedLedger;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.PipelineDefinition;
import stirling.software.proprietary.policy.model.PipelineInput;
import stirling.software.proprietary.policy.model.PipelineStep;
import stirling.software.proprietary.policy.model.PipelineValidation;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.model.PolicyRun;
import stirling.software.proprietary.policy.model.PolicyRunView;
import stirling.software.proprietary.policy.progress.PolicyProgressListener;
import stirling.software.proprietary.policy.source.EditorSource;
import stirling.software.proprietary.policy.source.Source;
import stirling.software.proprietary.policy.source.SourceAccessGuard;
import stirling.software.proprietary.policy.source.SourceDocCounter;
import stirling.software.proprietary.policy.source.SourceStore;
import stirling.software.proprietary.policy.trigger.PolicyTriggerManager;
import stirling.software.proprietary.util.SecretMasker;

import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
@DisplayName("PolicyController")
class PolicyControllerTest {

    private static final String ADD_PASSWORD = "/api/v1/security/add-password";
    private static final StepSecrets STEP_SECRETS =
            StepSecrets.forSecrets(Map.of(ADD_PASSWORD, Set.of("password", "ownerPassword")));

    @Mock private PolicyRunner policyRunner;
    @Mock private PolicyRunRegistry runRegistry;
    @Mock private stirling.software.proprietary.policy.store.PolicyStore policyStore;
    @Mock private SourceStore sourceStore;
    @Mock private SourceAccessGuard sourceAccessGuard;
    @Mock private SourceDocCounter docCounter;
    @Mock private PolicyValidator policyValidator;
    @Mock private PolicyAccessGuard policyAccessGuard;
    @Mock private PolicyManagementAuthority policyManagementAuthority;
    @Mock private PolicyTriggerManager policyTriggerManager;

    @Mock
    private stirling.software.proprietary.policy.overview.PolicyOverviewService
            policyOverviewService;

    @Mock private stirling.software.proprietary.policy.asset.PolicyAssetCleaner assetCleaner;

    @Mock private stirling.software.proprietary.policy.asset.PolicyAssetResolver assetResolver;

    @Mock private ProcessedLedger processedLedger;

    // Real, not mocked: the run endpoints spool uploads through it.
    private final TempFileManager tempFileManager =
            new TempFileManager(new TempFileRegistry(), new ApplicationProperties());

    @Mock private JobOwnershipService jobOwnershipService;

    private ApplicationProperties applicationProperties;
    private final JobStore jobStore = new InProcessJobStore();
    private PolicyController controller;

    private final java.util.List<stirling.software.proprietary.policy.trigger.PolicyTrigger>
            policyTriggers =
                    java.util.List.of(
                            trigger("schedule", false, java.util.Set.of()),
                            trigger("folder-watch", true, java.util.Set.of("folder")));

    @BeforeEach
    void setUp() {
        applicationProperties = new ApplicationProperties();
        controller =
                new PolicyController(
                        policyRunner,
                        runRegistry,
                        policyStore,
                        sourceStore,
                        sourceAccessGuard,
                        docCounter,
                        policyValidator,
                        policyAccessGuard,
                        policyManagementAuthority,
                        policyTriggerManager,
                        policyOverviewService,
                        assetCleaner,
                        assetResolver,
                        processedLedger,
                        policyTriggers,
                        applicationProperties,
                        tempFileManager,
                        jobOwnershipService,
                        jobStore,
                        STEP_SECRETS);
    }

    @Test
    void validateReportsAChainThatCannotRun() {
        // Delegates to PolicyValidator so the endpoint and the save-time gate cannot disagree.
        ToolDiagnostic mismatch =
                ToolDiagnostic.error(
                        1, ToolDiagnostic.FORMAT_MISMATCH, "rotate cannot take an image");
        when(policyValidator.diagnoseChain(anyList(), any())).thenReturn(List.of(mismatch));

        PipelineValidation.Response response =
                controller.validateChain(
                        new PipelineValidation.Request(
                                List.of(
                                        new PipelineStep(
                                                "/api/v1/misc/extract-images", Map.of(), Map.of()),
                                        new PipelineStep(
                                                "/api/v1/general/rotate-pdf", Map.of(), Map.of())),
                                null));

        assertFalse(response.valid());
        assertEquals(List.of(mismatch), response.diagnostics());
    }

    @Test
    void validateReportsAWorkableChainAsValid() {
        // Warnings and fan-out notes come back without making the chain invalid.
        ToolDiagnostic fanOut =
                ToolDiagnostic.info(1, ToolDiagnostic.FAN_OUT, "runs once per file");
        when(policyValidator.diagnoseChain(anyList(), any())).thenReturn(List.of(fanOut));

        PipelineValidation.Response response =
                controller.validateChain(
                        new PipelineValidation.Request(
                                List.of(
                                        new PipelineStep(
                                                "/api/v1/general/split-pages", Map.of(), Map.of()),
                                        new PipelineStep(
                                                "/api/v1/general/rotate-pdf", Map.of(), Map.of())),
                                null));

        assertTrue(response.valid());
        assertEquals(List.of(fanOut), response.diagnostics());
    }

    @Test
    void validateToleratesNoSteps() {
        when(policyValidator.diagnoseChain(anyList(), any())).thenReturn(List.of());

        PipelineValidation.Response response =
                controller.validateChain(new PipelineValidation.Request(null, null));

        assertTrue(response.valid());
    }

    private static stirling.software.proprietary.policy.trigger.PolicyTrigger trigger(
            String type, boolean requiresSource, java.util.Set<String> sourceTypes) {
        return new stirling.software.proprietary.policy.trigger.PolicyTrigger() {
            @Override
            public String type() {
                return type;
            }

            @Override
            public boolean requiresSource() {
                return requiresSource;
            }

            @Override
            public java.util.Set<String> supportedSourceTypes() {
                return sourceTypes;
            }
        };
    }

    private static PipelineStep addPasswordStep(String password) {
        return new PipelineStep(ADD_PASSWORD, Map.of("password", password, "keyLength", 256));
    }

    private static Policy passwordPolicy(String id, String password) {
        return new Policy(
                id, "name", "owner", true, List.of(), List.of(addPasswordStep(password)), null, 1L);
    }

    private static PipelineDefinition definitionWithStep() {
        return requestWithStep().toDefinition();
    }

    private static AdHocRunRequest requestWithStep() {
        return new AdHocRunRequest(
                "pipe", List.of(new PipelineStep("/api/v1/misc/compress-pdf", null)), List.of());
    }

    private static Policy policy(String id, Long teamId) {
        return new Policy(id, "name", "owner", true, List.of(), List.of(), null, teamId);
    }

    private static Policy s3OutputPolicy(String id, String secret) {
        OutputSpec output =
                new OutputSpec(
                        "s3",
                        Map.of(
                                "bucket", "outbox",
                                "accessKeyId", "AKIAEXAMPLE",
                                "secretAccessKey", secret));
        return new Policy(id, "name", "owner", true, List.of(), List.of(), output, 1L);
    }

    private static PolicyRunHandle handle(String runId) {
        PolicyRun run =
                new PolicyRun(runId, null, definitionWithStep(), null, null, null, null, null);
        return new PolicyRunHandle(runId, CompletableFuture.completedFuture(run));
    }

    @Nested
    @DisplayName("run (ad-hoc)")
    class Run {

        @Test
        @DisplayName("accepts a runnable pipeline and returns a run id")
        void runsAdHoc() throws Exception {
            when(policyRunner.runAdHoc(any(), any(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(handle("run-1"));

            ResponseEntity<JobResponse<Void>> response =
                    controller.run(requestWithStep(), null, new PolicyRunFiles());

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
            assertThat(response.getBody().getJobId()).isEqualTo("run-1");
            verify(policyValidator).validateRunnableSteps(definitionWithStep().steps());
        }

        @Test
        @DisplayName("never hands client-supplied routing to the engine")
        void dropsClientSuppliedRouting() throws Exception {
            // A routed destination is delivered without an access check, so a request must not be
            // able to carry one. The app's mapper ignores unknown keys, as this one does.
            JsonMapper mapper =
                    JsonMapper.builder()
                            .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                            .build();
            String json =
                    """
                    {"name": "pipe",
                     "steps": [{"operation": "/api/v1/misc/compress-pdf"}],
                     "routing": [{"rule": {"field": "document.extension", "operator": "matches-any",
                                           "values": ["pdf"], "outputId": "unused"},
                                  "destination": {"type": "s3", "options": {"connectionId": 1}}}]}
                    """;
            assertThat(mapper.readValue(json, PipelineDefinition.class).routing()).hasSize(1);
            when(policyRunner.runAdHoc(any(), any(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(handle("run-1"));

            controller.run(
                    mapper.readValue(json, AdHocRunRequest.class), null, new PolicyRunFiles());

            ArgumentCaptor<PipelineDefinition> submitted =
                    ArgumentCaptor.forClass(PipelineDefinition.class);
            verify(policyRunner).runAdHoc(submitted.capture(), any(), any());
            assertThat(submitted.getValue().routing()).isEmpty();
        }

        @Test
        @DisplayName("feeds the editor source, scoped to the caller's team")
        void adHocRunFeedsTheEditorSource() throws Exception {
            when(policyRunner.runAdHoc(any(), any(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(handle("run-1"));
            when(sourceAccessGuard.currentTeamId()).thenReturn(3L);

            controller.run(requestWithStep(), null, new PolicyRunFiles());

            verify(docCounter).record(EditorSource.counterKey(3L), 0L);
        }

        @Test
        @DisplayName("deletes the uploaded files once the run settles")
        void uploadsAreDeletedOnceTheRunSettles() throws Exception {
            CompletableFuture<PolicyRun> completion = new CompletableFuture<>();
            ArgumentCaptor<PolicyInputs> inputs = ArgumentCaptor.forClass(PolicyInputs.class);
            when(policyRunner.runAdHoc(any(), inputs.capture(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(new PolicyRunHandle("run-1", completion));

            controller.run(requestWithStep(), null, oneUpload());

            File upload = inputs.getValue().primary().get(0).getFile();
            assertThat(upload).exists();
            completion.complete(null);
            assertThat(upload).doesNotExist();
        }

        @Test
        @DisplayName("deletes the uploaded files when the run cannot start")
        void uploadsAreDeletedWhenTheRunCannotStart() throws Exception {
            ArgumentCaptor<PolicyInputs> inputs = ArgumentCaptor.forClass(PolicyInputs.class);
            when(policyRunner.runAdHoc(any(), inputs.capture(), eq(PolicyProgressListener.NOOP)))
                    .thenThrow(new IllegalStateException("no licence"));

            assertThatThrownBy(() -> controller.run(requestWithStep(), null, oneUpload()))
                    .isInstanceOf(IllegalStateException.class);

            assertThat(inputs.getValue().primary().get(0).getFile()).doesNotExist();
        }

        private PolicyRunFiles oneUpload() {
            PolicyRunFiles files = new PolicyRunFiles();
            files.setFileInput(
                    List.of(
                            new MockMultipartFile(
                                    "fileInput", "a.pdf", "application/pdf", "pdf".getBytes())));
            return files;
        }

        @Test
        @DisplayName("rejects a pipeline with no steps")
        void rejectsEmptyPipeline() {
            AdHocRunRequest empty = new AdHocRunRequest("pipe", List.of(), List.of());

            assertThatThrownBy(() -> controller.run(empty, null, new PolicyRunFiles()))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.BAD_REQUEST));
        }

        @Test
        @DisplayName("rejects unknown operations or too many steps before anything runs")
        void rejectsUnrunnableSteps() {
            doThrow(new IllegalArgumentException("pipeline cannot run - step 1: Unknown operation"))
                    .when(policyValidator)
                    .validateRunnableSteps(any());

            assertThatThrownBy(() -> controller.run(requestWithStep(), null, new PolicyRunFiles()))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e -> {
                                ResponseStatusException rse = (ResponseStatusException) e;
                                assertThat(rse.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                                assertThat(rse.getReason()).contains("Unknown operation");
                            });
            verify(policyRunner, never()).runAdHoc(any(), any(), any());
        }

        @Test
        @DisplayName("rejects an ad-hoc output the caller cannot use, on the request thread")
        void rejectsUnauthorizedAdHocOutput() {
            // The confused-deputy guard: an S3 output referencing a connection the caller may not
            // use is validated here (principal present) and refused before any worker dispatch.
            AdHocRunRequest request =
                    new AdHocRunRequest(
                            "pipe",
                            List.of(new PipelineStep("/api/v1/misc/compress-pdf", null)),
                            List.of(new OutputSpec("s3", Map.of("connectionId", 999))));
            doThrow(new IllegalArgumentException("unknown or inaccessible s3 connection"))
                    .when(policyValidator)
                    .validateOutput(any(), any());

            assertThatThrownBy(() -> controller.run(request, null, new PolicyRunFiles()))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.BAD_REQUEST));
            verify(policyRunner, never()).runAdHoc(any(), any(), any());
        }

        @Test
        @DisplayName("resolves stored assets from the supplied policy when the caller may edit it")
        void resolvesStoredAssetsForEditor() throws Exception {
            applicationProperties.getSecurity().setEnableLogin(false); // editing allowed
            Policy p = policy("pol-1", 1L);
            when(policyStore.get("pol-1")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(assetResolver.resolve(eq(p), any())).thenAnswer(inv -> inv.getArgument(1));
            when(policyRunner.runAdHoc(any(), any(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(handle("run-1"));

            controller.run(requestWithStep(), "pol-1", new PolicyRunFiles());

            verify(assetResolver).resolve(eq(p), any());
        }

        @Test
        @DisplayName("does not resolve stored assets for a non-manager")
        void skipsStoredAssetsForNonManager() throws Exception {
            // The exfiltration guard: only an editor (manager) may resolve a policy's stored asset
            // bindings, so a member can't rebind one into an ad-hoc step to read it back. Checked
            // before any lookup, so the store is never even consulted.
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(false);
            when(policyRunner.runAdHoc(any(), any(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(handle("run-1"));

            controller.run(requestWithStep(), "pol-1", new PolicyRunFiles());

            verify(assetResolver, never()).resolve(any(), any());
            verify(policyStore, never()).get(any());
        }

        @Test
        @DisplayName("resolves stored assets for a manager")
        void resolvesStoredAssetsForManager() throws Exception {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(true);
            Policy p = policy("pol-1", 1L);
            when(policyStore.get("pol-1")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(assetResolver.resolve(eq(p), any())).thenAnswer(inv -> inv.getArgument(1));
            when(policyRunner.runAdHoc(any(), any(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(handle("run-1"));

            controller.run(requestWithStep(), "pol-1", new PolicyRunFiles());

            verify(assetResolver).resolve(eq(p), any());
        }

        @Test
        @DisplayName("restores a test run's step passwords from the saved policy for an editor")
        void restoresStepPasswordsForEditor() throws Exception {
            applicationProperties.getSecurity().setEnableLogin(false); // editing allowed
            Policy saved = passwordPolicy("pol-1", "Open-Sesame");
            when(policyStore.get("pol-1")).thenReturn(Optional.of(saved));
            when(policyAccessGuard.canAccess(saved)).thenReturn(true);
            when(assetResolver.resolve(eq(saved), any())).thenAnswer(inv -> inv.getArgument(1));
            when(policyRunner.runAdHoc(any(), any(), eq(PolicyProgressListener.NOOP)))
                    .thenReturn(handle("run-1"));

            controller.run(
                    new AdHocRunRequest(
                            "pipe", List.of(addPasswordStep(SecretMasker.REDACTED)), List.of()),
                    "pol-1",
                    new PolicyRunFiles());

            ArgumentCaptor<PipelineDefinition> submitted =
                    ArgumentCaptor.forClass(PipelineDefinition.class);
            verify(policyRunner).runAdHoc(submitted.capture(), any(), any());
            assertThat(submitted.getValue().steps().getFirst().parameters())
                    .containsEntry("password", "Open-Sesame");
        }

        @Test
        @DisplayName("refuses a masked step password rather than run it as the password")
        void rejectsMaskedStepPasswordForMember() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(false);
            AdHocRunRequest copied =
                    new AdHocRunRequest(
                            "pipe", List.of(addPasswordStep(SecretMasker.REDACTED)), List.of());

            assertThatThrownBy(() -> controller.run(copied, "pol-1", new PolicyRunFiles()))
                    .isInstanceOfSatisfying(
                            ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
            verify(policyStore, never()).get(any());
            verify(policyRunner, never()).runAdHoc(any(), any(), any());
        }
    }

    @Nested
    @DisplayName("runStream (SSE)")
    class RunStream {

        @Test
        @DisplayName("returns an emitter for a runnable pipeline")
        void returnsEmitter() throws Exception {
            when(policyRunner.runAdHoc(any(), any(), any())).thenReturn(handle("run-2"));

            SseEmitter emitter =
                    controller.runStream(requestWithStep(), null, new PolicyRunFiles());

            assertThat(emitter).isNotNull();
        }

        @Test
        @DisplayName("rejects a pipeline with no steps")
        void rejectsEmpty() {
            AdHocRunRequest empty = new AdHocRunRequest("pipe", List.of(), List.of());

            assertThatThrownBy(() -> controller.runStream(empty, null, new PolicyRunFiles()))
                    .isInstanceOf(ResponseStatusException.class);
        }
    }

    @Nested
    @DisplayName("status")
    class Status {

        @Test
        @DisplayName("returns the run view when present")
        void found() {
            PolicyRun run =
                    new PolicyRun(
                            "run-3", null, definitionWithStep(), null, null, null, null, null);
            when(runRegistry.get("run-3")).thenReturn(run);
            when(jobOwnershipService.extractJobId("run-3")).thenReturn("run-3");
            when(jobOwnershipService.createScopedJobKey("run-3")).thenReturn("run-3");

            ResponseEntity<PolicyRunView> response = controller.status("run-3");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody().runId()).isEqualTo("run-3");
        }

        @Test
        void rejectsAnotherUsersRunBeforeReadingLocalOrSharedState() {
            when(jobOwnershipService.extractJobId("alice:run")).thenReturn("run");
            when(jobOwnershipService.createScopedJobKey("run")).thenReturn("bob:run");

            assertThat(controller.status("alice:run").getStatusCode())
                    .isEqualTo(HttpStatus.NOT_FOUND);
            verifyNoInteractions(runRegistry);
        }

        @Test
        void returnsTheOwnersSharedRunWhenItIsNotLocal() {
            when(jobOwnershipService.extractJobId("alice:run")).thenReturn("run");
            when(jobOwnershipService.createScopedJobKey("run")).thenReturn("alice:run");
            jobStore.put(
                    new JobStoreEntry(
                            "alice:run",
                            JobStoreEntry.JobState.COMPLETE,
                            "peer",
                            Instant.now(),
                            Instant.now(),
                            null,
                            List.of("output"),
                            Map.of("policyId", "pipeline")),
                    Duration.ofMinutes(5));

            assertThat(controller.status("alice:run").getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(controller.status("alice:run").getBody().outputs()).hasSize(1);
        }

        @Test
        void returnsAnotherNodesAdHocRunWithItsFileNames() {
            when(jobOwnershipService.extractJobId("alice:adhoc")).thenReturn("adhoc");
            when(jobOwnershipService.createScopedJobKey("adhoc")).thenReturn("alice:adhoc");
            ResultFile output = new ResultFile("f", "out.pdf", "application/pdf", 7);
            jobStore.put(
                    new JobStoreEntry(
                            "alice:adhoc",
                            JobStoreEntry.JobState.COMPLETE,
                            "peer",
                            Instant.now(),
                            Instant.now(),
                            null,
                            List.of("f"),
                            Map.of("externalOutput", "false"),
                            new JobStoreEntry.SharedResult(List.of(output), null, List.of())),
                    Duration.ofMinutes(5));

            assertThat(controller.status("alice:adhoc").getBody().outputs())
                    .containsExactly(output);
            assertThat(controller.status("alice:adhoc").getBody().errorSubscribed()).isNull();
        }

        @Test
        void anotherNodesOrdinaryJobIsNotARun() {
            when(jobOwnershipService.extractJobId("alice:job")).thenReturn("job");
            when(jobOwnershipService.createScopedJobKey("job")).thenReturn("alice:job");
            jobStore.put(
                    new JobStoreEntry(
                            "alice:job",
                            JobStoreEntry.JobState.COMPLETE,
                            "peer",
                            Instant.now(),
                            Instant.now(),
                            null,
                            List.of(),
                            Map.of(),
                            new JobStoreEntry.SharedResult(List.of(), "1", List.of())),
                    Duration.ofMinutes(5));

            assertThat(controller.status("alice:job").getStatusCode())
                    .isEqualTo(HttpStatus.NOT_FOUND);
        }

        @Test
        void returnsWhyAnotherNodesRunWasBlocked() {
            when(jobOwnershipService.extractJobId("alice:blocked")).thenReturn("blocked");
            when(jobOwnershipService.createScopedJobKey("blocked")).thenReturn("alice:blocked");
            jobStore.put(
                    new JobStoreEntry(
                            "alice:blocked",
                            JobStoreEntry.JobState.FAILED,
                            "peer",
                            Instant.now(),
                            Instant.now(),
                            "Usage limit reached",
                            List.of(),
                            Map.of(
                                    "externalOutput", "false",
                                    "errorCode", "PAYG_LIMIT_REACHED",
                                    "errorSubscribed", "false"),
                            new JobStoreEntry.SharedResult(List.of(), null, List.of())),
                    Duration.ofMinutes(5));

            var view = controller.status("alice:blocked").getBody();
            assertThat(view.errorCode()).isEqualTo("PAYG_LIMIT_REACHED");
            assertThat(view.errorSubscribed()).isFalse();
        }

        @Test
        @DisplayName("returns 404 when run is unknown")
        void notFound() {
            when(runRegistry.get("missing")).thenReturn(null);
            when(jobOwnershipService.extractJobId("missing")).thenReturn("missing");
            when(jobOwnershipService.createScopedJobKey("missing")).thenReturn("missing");

            ResponseEntity<PolicyRunView> response = controller.status("missing");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        }
    }

    @Nested
    @DisplayName("listRuns")
    class ListRuns {

        @Test
        @DisplayName("excludes ad-hoc runs and runs owned by others")
        void filtersRuns() {
            PolicyRun adHoc =
                    new PolicyRun(
                            "adhoc", null, definitionWithStep(), null, null, null, null, null);
            PolicyRun ownedStored =
                    new PolicyRun(
                            "owned",
                            "policy-A",
                            definitionWithStep(),
                            null,
                            null,
                            null,
                            null,
                            null);
            PolicyRun otherStored =
                    new PolicyRun(
                            "other",
                            "policy-B",
                            definitionWithStep(),
                            null,
                            null,
                            null,
                            null,
                            null);
            when(runRegistry.all()).thenReturn(List.of(adHoc, ownedStored, otherStored));

            // ownedByCurrentUser: strip then re-apply scope reproduces the key only for the owned
            // run
            when(jobOwnershipService.extractJobId(any())).thenAnswer(i -> i.getArgument(0));
            when(jobOwnershipService.createScopedJobKey("owned")).thenReturn("owned");
            when(jobOwnershipService.createScopedJobKey("other")).thenReturn("scoped-other");
            when(jobOwnershipService.createScopedJobKey("")).thenReturn("");

            List<PolicyRunView> views = controller.listRuns(null);

            assertThat(views).hasSize(1);
            assertThat(views.get(0).runId()).isEqualTo("owned");
        }

        @Test
        @DisplayName("lists the caller's runs from other nodes and nobody else's")
        void listsOwnSharedRuns() {
            when(runRegistry.all()).thenReturn(List.of());
            when(jobOwnershipService.extractJobId(any()))
                    .thenAnswer(i -> i.<String>getArgument(0).split(":")[1]);
            when(jobOwnershipService.createScopedJobKey(any()))
                    .thenAnswer(i -> "alice:" + i.getArgument(0));
            sharedRun("alice:1", Map.of("policyId", "policy-A"));
            sharedRun("alice:2", Map.of("policyId", "policy-B"));
            sharedRun("alice:adhoc", Map.of());
            sharedRun("bob:3", Map.of("policyId", "policy-A"));

            assertThat(controller.listRuns(null))
                    .extracting(PolicyRunView::runId)
                    .containsExactlyInAnyOrder("alice:1", "alice:2");
            assertThat(controller.listRuns("policy-A"))
                    .extracting(PolicyRunView::runId)
                    .containsExactly("alice:1");
        }

        private void sharedRun(String id, Map<String, String> meta) {
            jobStore.put(
                    new JobStoreEntry(
                            id,
                            JobStoreEntry.JobState.COMPLETE,
                            "peer",
                            Instant.now(),
                            Instant.now(),
                            null,
                            List.of(),
                            meta),
                    Duration.ofMinutes(5));
        }
    }

    @Nested
    @DisplayName("savePolicy")
    class SavePolicy {

        @Test
        @DisplayName("saves a new policy when editing is allowed")
        void savesNew() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(true);
            when(policyAccessGuard.ownerForNewPolicy()).thenReturn("alice");
            when(policyAccessGuard.teamForNewPolicy()).thenReturn(7L);
            Policy incoming = policy(null, null);
            when(policyStore.save(any())).thenAnswer(i -> i.getArgument(0));

            ResponseEntity<Policy> response = controller.savePolicy(incoming);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody().owner()).isEqualTo("alice");
            assertThat(response.getBody().teamId()).isEqualTo(7L);
            verify(policyValidator).validate(any());
            verify(policyTriggerManager).notifyPoliciesChanged();
        }

        @Test
        @DisplayName("a client-supplied surface is overwritten server-side")
        void surfaceIsServerStamped() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(true);
            when(policyAccessGuard.ownerForNewPolicy()).thenReturn("alice");
            when(policyAccessGuard.teamForNewPolicy()).thenReturn(7L);
            when(policyStore.save(any())).thenAnswer(i -> i.getArgument(0));

            Policy incoming = policy(null, null).withSurface("processing-folder");
            ResponseEntity<Policy> response = controller.savePolicy(incoming);

            // A forged folder-surface row would be operable through the folders API yet
            // invisible to team management.
            assertThat(response.getBody().surface()).isEqualTo(Policy.SURFACE_POLICY);
        }

        @Test
        @DisplayName("saving the sentinel back keeps the stored output secret")
        void saveRestoresOutputSecrets() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy existing = s3OutputPolicy("p1", "shh");
            when(policyStore.get("p1")).thenReturn(Optional.of(existing));
            when(policyAccessGuard.canAccess(existing)).thenReturn(true);
            when(policyStore.save(any())).thenAnswer(i -> i.getArgument(0));

            ResponseEntity<Policy> response =
                    controller.savePolicy(s3OutputPolicy("p1", SecretMasker.REDACTED));

            ArgumentCaptor<Policy> stored = ArgumentCaptor.forClass(Policy.class);
            verify(policyStore).save(stored.capture());
            assertThat(stored.getValue().output().options().get("secretAccessKey"))
                    .isEqualTo("shh");
            // The save response is masked again; only the store sees the real value.
            assertThat(response.getBody().output().options().get("secretAccessKey"))
                    .isEqualTo(SecretMasker.REDACTED);
        }

        @Test
        @DisplayName("saving the sentinel back keeps the stored step password")
        void saveRestoresStepPasswords() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy existing = passwordPolicy("p1", "Open-Sesame");
            when(policyStore.get("p1")).thenReturn(Optional.of(existing));
            when(policyAccessGuard.canAccess(existing)).thenReturn(true);
            when(policyStore.save(any())).thenAnswer(i -> i.getArgument(0));

            ResponseEntity<Policy> response =
                    controller.savePolicy(passwordPolicy("p1", SecretMasker.REDACTED));

            ArgumentCaptor<Policy> stored = ArgumentCaptor.forClass(Policy.class);
            verify(policyStore).save(stored.capture());
            assertThat(stored.getValue().steps().getFirst().parameters())
                    .containsEntry("password", "Open-Sesame");
            assertThat(response.getBody().steps().getFirst().parameters())
                    .containsEntry("password", SecretMasker.REDACTED);
        }

        @Test
        @DisplayName("refuses a step password sentinel with no stored password behind it")
        void rejectsUnrestorableStepPassword() {
            applicationProperties.getSecurity().setEnableLogin(false);

            assertThatThrownBy(
                            () ->
                                    controller.savePolicy(
                                            passwordPolicy(null, SecretMasker.REDACTED)))
                    .isInstanceOfSatisfying(
                            ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
            verify(policyStore, never()).save(any());
        }

        @Test
        @DisplayName("forbidden when a non-manager saves any pipeline or policy")
        void forbidsSaveForNonManager() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(false);

            // Editing is manager-only regardless of the Pipeline vs Policy (required) flag, so even
            // an ordinary pipeline is refused - and the gate runs before any lookup.
            assertThatThrownBy(() -> controller.savePolicy(policy(null, null)))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.FORBIDDEN));
            verify(policyStore, never()).save(any());
            verify(policyStore, never()).get(any());
            verify(policyTriggerManager, never()).notifyPoliciesChanged();
        }

        @Test
        @DisplayName(
                "the manager gate runs before validation, so a forbidden save never leaks a 400")
        void gatePrecedesValidation() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(false);
            // A required policy that also references an unknown source: reaching the source and
            // validation checks would surface a 400. The 403 must win, so a non-manager can't
            // probe those errors on a save they're forbidden from performing.
            Policy withUnknownSource =
                    new Policy(
                            null,
                            "name",
                            "owner",
                            true,
                            true,
                            "",
                            List.of(PipelineInput.manual("src-missing")),
                            List.of(),
                            null,
                            List.of(),
                            null,
                            null,
                            Policy.SURFACE_POLICY,
                            List.of());

            assertThatThrownBy(() -> controller.savePolicy(withUnknownSource))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.FORBIDDEN));
            verify(policyValidator, never()).validate(any());
            verify(policyStore, never()).save(any());
        }

        @Test
        @DisplayName("bad request when validation fails")
        void validationFails() {
            applicationProperties.getSecurity().setEnableLogin(false);
            when(policyAccessGuard.ownerForNewPolicy()).thenReturn(null);
            when(policyAccessGuard.teamForNewPolicy()).thenReturn(null);
            org.mockito.Mockito.doThrow(new IllegalArgumentException("bad output"))
                    .when(policyValidator)
                    .validate(any());

            assertThatThrownBy(() -> controller.savePolicy(policy(null, null)))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.BAD_REQUEST));
        }

        @Test
        @DisplayName("not found when updating a policy in another team")
        void crossTeamNotFound() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy existing = policy("p1", 99L);
            when(policyStore.get("p1")).thenReturn(Optional.of(existing));
            when(policyAccessGuard.canAccess(existing)).thenReturn(false);

            assertThatThrownBy(() -> controller.savePolicy(policy("p1", null)))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.NOT_FOUND));
        }

        @Test
        @DisplayName("update preserves the existing owner and team")
        void updatePreservesOwnership() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy existing =
                    new Policy("p2", "name", "origOwner", true, List.of(), List.of(), null, 3L);
            when(policyStore.get("p2")).thenReturn(Optional.of(existing));
            when(policyAccessGuard.canAccess(existing)).thenReturn(true);
            when(policyStore.save(any())).thenAnswer(i -> i.getArgument(0));

            ResponseEntity<Policy> response =
                    controller.savePolicy(
                            new Policy(
                                    "p2", "name", "forged", true, List.of(), List.of(), null, 77L));

            assertThat(response.getBody().owner()).isEqualTo("origOwner");
            assertThat(response.getBody().teamId()).isEqualTo(3L);
        }

        @Test
        @DisplayName("hands the pre-save version to the asset cleaner")
        void cleansUpAssetsTheEditDropped() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy existing =
                    new Policy("p2", "name", "owner", true, List.of(), List.of(), null, 3L);
            when(policyStore.get("p2")).thenReturn(Optional.of(existing));
            when(policyAccessGuard.canAccess(existing)).thenReturn(true);
            when(policyStore.save(any())).thenAnswer(i -> i.getArgument(0));

            controller.savePolicy(
                    new Policy("p2", "name", "owner", true, List.of(), List.of(), null, 3L));

            verify(assetCleaner).cleanupAfterSave(eq(existing), any());
        }
    }

    @Nested
    @DisplayName("listPolicies / getPolicy")
    class ListAndGet {

        @Test
        @DisplayName("listPolicies returns team-visible policies")
        void listVisible() {
            List<Policy> all = List.of(policy("a", 1L), policy("b", 1L));
            when(policyAccessGuard.visibleFrom(policyStore)).thenReturn(all);

            List<Policy> result = controller.listPolicies();

            assertThat(result).hasSize(2);
        }

        @Test
        @DisplayName("a processing-folder row is invisible to the policies surface")
        void getRefusesAProcessingFolderRow() {
            Policy pair = policy("f", 1L).withSurface(Policy.SURFACE_PROCESSING_FOLDER);
            when(policyStore.get("f")).thenReturn(Optional.of(pair));

            // Even its owner cannot reach it here; only the folder route serves it.
            assertThat(controller.getPolicy("f").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        }

        @Test
        @DisplayName("getPolicy returns the policy when accessible")
        void getAccessible() {
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);

            ResponseEntity<Policy> response = controller.getPolicy("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody().id()).isEqualTo("a");
        }

        @Test
        @DisplayName("getPolicy returns output secrets as the redaction sentinel")
        void getMasksOutputSecrets() {
            Policy p = s3OutputPolicy("a", "shh");
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);

            Policy read = controller.getPolicy("a").getBody();

            assertThat(read.output().options().get("secretAccessKey"))
                    .isEqualTo(SecretMasker.REDACTED);
            assertThat(read.output().options().get("bucket")).isEqualTo("outbox");
        }

        @Test
        @DisplayName("step passwords are returned as the sentinel, even to a policy editor")
        void readsMaskStepPasswords() {
            applicationProperties.getSecurity().setEnableLogin(false); // editing allowed
            Policy p = passwordPolicy("a", "Open-Sesame");
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(policyAccessGuard.visibleFrom(policyStore)).thenReturn(List.of(p));

            Policy read = controller.getPolicy("a").getBody();
            Policy listed = controller.listPolicies().getFirst();

            for (Policy policy : List.of(read, listed)) {
                assertThat(policy.steps().getFirst().parameters())
                        .containsEntry("password", SecretMasker.REDACTED)
                        .containsEntry("keyLength", 256);
            }
        }

        @Test
        @DisplayName("getPolicy returns 404 when not accessible")
        void getNotAccessible() {
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(false);

            ResponseEntity<Policy> response = controller.getPolicy("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        }

        @Test
        @DisplayName("getPolicy returns 404 when missing")
        void getMissing() {
            when(policyStore.get("z")).thenReturn(Optional.empty());

            ResponseEntity<Policy> response = controller.getPolicy("z");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        }
    }

    @Nested
    @DisplayName("deletePolicy")
    class DeletePolicy {

        @Test
        @DisplayName("deletes an accessible policy")
        void deletes() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(policyStore.delete("a")).thenReturn(true);

            ResponseEntity<Void> response = controller.deletePolicy("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
            verify(processedLedger).clearPolicy("a");
            verify(assetCleaner).cleanupAfterDelete(p);
            verify(policyTriggerManager).notifyPoliciesChanged();
        }

        @Test
        @DisplayName("returns 404 when policy is not accessible")
        void notAccessible() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(false);

            ResponseEntity<Void> response = controller.deletePolicy("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            verify(policyStore, never()).delete(any());
            verify(policyTriggerManager, never()).notifyPoliciesChanged();
        }

        @Test
        @DisplayName("forbidden when a non-manager deletes any pipeline")
        void forbidsDeleteForNonManager() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(false);

            // The gate runs before any lookup, so a delete by a non-manager is refused outright.
            assertThatThrownBy(() -> controller.deletePolicy("a"))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.FORBIDDEN));
            verify(policyStore, never()).delete(any());
            verify(policyStore, never()).get(any());
        }
    }

    @Nested
    @DisplayName("clearProcessedHistory")
    class ClearProcessedHistory {

        @Test
        @DisplayName("clears an accessible policy's history")
        void clears() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);

            ResponseEntity<Void> response = controller.clearProcessedHistory("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
            verify(processedLedger).clearPolicy("a");
        }

        @Test
        @DisplayName("returns 404 when policy is not accessible")
        void notAccessible() {
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(false);

            ResponseEntity<Void> response = controller.clearProcessedHistory("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            verify(processedLedger, never()).clearPolicy(any());
        }

        @Test
        @DisplayName("forbidden when a non-manager clears any pipeline's history")
        void forbidsClearForNonManager() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(false);

            // The gate runs before any lookup, so a clear by a non-manager is refused outright.
            assertThatThrownBy(() -> controller.clearProcessedHistory("a"))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.FORBIDDEN));
            verify(processedLedger, never()).clearPolicy(any());
            verify(policyStore, never()).get(any());
        }
    }

    @Nested
    @DisplayName("permissions")
    class Permissions {

        @Test
        @DisplayName("a manager may manage policies")
        void managerCanManage() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(true);

            assertThat(controller.permissions().canManagePolicies()).isTrue();
        }

        @Test
        @DisplayName("a non-manager may not manage policies")
        void nonManagerCannotManage() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canEditPolicies()).thenReturn(false);

            assertThat(controller.permissions().canManagePolicies()).isFalse();
        }

        @Test
        @DisplayName("single-user (login off) may manage policies without a role")
        void singleUserCanManage() {
            applicationProperties.getSecurity().setEnableLogin(false);

            assertThat(controller.permissions().canManagePolicies()).isTrue();
            verify(policyManagementAuthority, never()).canEditPolicies();
        }
    }

    @Nested
    @DisplayName("runStoredPolicy")
    class RunStoredPolicy {

        /** What an editor sends: the documents, plus its own id for a single one of them. */
        private PolicyRunFiles filesWith(String fileId, int documents) {
            PolicyRunFiles files = new PolicyRunFiles();
            files.setFileId(fileId);
            files.setFileInput(
                    java.util.stream.IntStream.range(0, documents)
                            .mapToObj(
                                    i ->
                                            (org.springframework.web.multipart.MultipartFile)
                                                    new MockMultipartFile(
                                                            "fileInput",
                                                            "doc" + i + ".pdf",
                                                            "application/pdf",
                                                            ("pdf-" + i).getBytes()))
                            .toList());
            return files;
        }

        private String documentReferenceOf(PolicyRunFiles files) throws Exception {
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(policyRunner.runWith(eq(p), any(), eq(PolicyProgressListener.NOOP), any()))
                    .thenReturn(handle("run-9"));

            controller.runStoredPolicy("a", files);

            ArgumentCaptor<String> reference = ArgumentCaptor.forClass(String.class);
            verify(policyRunner)
                    .runWith(eq(p), any(), eq(PolicyProgressListener.NOOP), reference.capture());
            return reference.getValue();
        }

        @Test
        void rejectsLegacyEditorCorpusExportsBeforeStartingARun() {
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            doThrow(new IllegalArgumentException("Editor policies must return PDFs"))
                    .when(policyValidator)
                    .validateEditorOutput(p);

            assertThatThrownBy(() -> controller.runStoredPolicy("a", new PolicyRunFiles()))
                    .isInstanceOfSatisfying(
                            ResponseStatusException.class,
                            error -> {
                                assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                                assertThat(error.getReason())
                                        .contains("Editor policies must return PDFs");
                            });
            verify(policyRunner, never()).runWith(any(), any(), any(), any());
        }

        @Test
        @DisplayName("runs a stored, accessible policy")
        void runsStored() throws Exception {
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(policyRunner.runWith(eq(p), any(), eq(PolicyProgressListener.NOOP), any()))
                    .thenReturn(handle("run-9"));

            ResponseEntity<JobResponse<Void>> response =
                    controller.runStoredPolicy("a", new PolicyRunFiles());

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
            assertThat(response.getBody().getJobId()).isEqualTo("run-9");
        }

        @Test
        @DisplayName("records the caller's own id for a single-document run")
        void carriesTheCallersDocumentReference() throws Exception {
            // The point of the field: a failure names a document the client that started it can
            // resolve.
            assertThat(documentReferenceOf(filesWith("editor-file-1", 1)))
                    .isEqualTo("editor-file-1");
        }

        @Test
        @DisplayName("records nothing when the run carries several documents")
        void refusesToGuessWhichOfSeveralDocumentsItIs() throws Exception {
            // One incident, one reference: naming one of several would attribute it to whichever
            // bound first.
            assertThat(documentReferenceOf(filesWith("editor-file-1", 3))).isNull();
        }

        @Test
        void refusesAnInaccessibleDestinationBeforeSubmittingTheEditorCopy() {
            Policy p = policy("a", 1L).withOutputIds(List.of("other-team"));
            Source destination =
                    new Source(
                            "other-team",
                            "Private",
                            "folder",
                            Map.of("directory", "/out"),
                            true,
                            "owner",
                            2L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(sourceStore.get("other-team")).thenReturn(Optional.of(destination));
            when(sourceAccessGuard.canAccess(destination)).thenReturn(false);
            assertThatThrownBy(() -> controller.runStoredPolicy("a", new PolicyRunFiles()))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.BAD_REQUEST));
            verifyNoInteractions(policyRunner);
        }

        @Test
        @DisplayName("keeps the reference when the one document sent was empty")
        void keepsTheReferenceForAnEmptyUpload() throws Exception {
            // An empty part resolves to no input at all, so this once fell to the several-documents
            // guard and filed the failure against no document. The bell lists only rows naming one,
            // so the row a reader could see least of became the row they were not shown.
            PolicyRunFiles files = new PolicyRunFiles();
            files.setFileId("editor-file-1");
            files.setFileInput(
                    List.of(
                            new MockMultipartFile(
                                    "fileInput", "empty.pdf", "application/pdf", new byte[0])));

            assertThat(documentReferenceOf(files)).isEqualTo("editor-file-1");
        }

        @Test
        @DisplayName("records nothing when the caller sent no id")
        void toleratesACallerThatSendsNoReference() throws Exception {
            assertThat(documentReferenceOf(filesWith(null, 1))).isNull();
        }

        @Test
        @DisplayName("records nothing for a blank id")
        void treatsABlankReferenceAsNone() throws Exception {
            assertThat(documentReferenceOf(filesWith("   ", 1))).isNull();
        }

        @Test
        @DisplayName("not found when the stored policy is inaccessible")
        void notFound() {
            when(policyStore.get("a")).thenReturn(Optional.empty());

            assertThatThrownBy(() -> controller.runStoredPolicy("a", new PolicyRunFiles()))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.NOT_FOUND));
        }
    }

    @Nested
    @DisplayName("triggers / trigger")
    class Triggers {

        @Test
        @DisplayName("lists triggers sorted, with source compatibility")
        void listsTriggers() {
            List<stirling.software.proprietary.policy.trigger.TriggerInfo> infos =
                    controller.triggers();

            assertThat(infos).extracting(t -> t.type()).containsExactly("folder-watch", "schedule");
            stirling.software.proprietary.policy.trigger.TriggerInfo folderWatch = infos.get(0);
            assertThat(folderWatch.requiresSource()).isTrue();
            assertThat(folderWatch.supportedSourceTypes()).containsExactly("folder");
            assertThat(infos.get(1).requiresSource()).isFalse();
            assertThat(infos.get(1).supportedSourceTypes()).isEmpty();
        }

        @Test
        @DisplayName("trigger runs an accessible policy against its sources and returns the sweep")
        void triggersRun() {
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            SweepOutcome outcome = new SweepOutcome(List.of("run-a", "run-b"), 3, 1, 0, 0, 0);
            when(policyRunner.run(p, SweepKind.USER)).thenReturn(outcome);

            ResponseEntity<SweepOutcome> response = controller.trigger("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
            assertThat(response.getBody()).isEqualTo(outcome);
        }

        @Test
        @DisplayName("trigger is 404 when the policy is inaccessible")
        void triggerNotFound() {
            when(policyStore.get("z")).thenReturn(Optional.empty());

            assertThatThrownBy(() -> controller.trigger("z"))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.NOT_FOUND));
        }

        @Test
        @DisplayName("trigger is forbidden for a team member who cannot manage policies")
        void triggerForbiddenForMember() {
            // Sweeping a policy's configured sources is a policy-management capability, so being
            // in the policy's team is not on its own enough to perform it.
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canTriggerPolicies()).thenReturn(false);

            assertThatThrownBy(() -> controller.trigger("a"))
                    .isInstanceOf(ResponseStatusException.class)
                    .satisfies(
                            e ->
                                    assertThat(((ResponseStatusException) e).getStatusCode())
                                            .isEqualTo(HttpStatus.FORBIDDEN));
            // Rejected before the policy is looked up, so no run starts.
            verify(policyRunner, never()).run(any());
            verify(policyStore, never()).get(any());
        }

        @Test
        @DisplayName("trigger runs for a caller who may manage policies")
        void triggerAllowedForLeader() {
            applicationProperties.getSecurity().setEnableLogin(true);
            when(policyManagementAuthority.canTriggerPolicies()).thenReturn(true);
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            SweepOutcome outcome = new SweepOutcome(List.of("run-a"), 1, 0, 0, 0, 0);
            when(policyRunner.run(p, SweepKind.USER)).thenReturn(outcome);

            ResponseEntity<SweepOutcome> response = controller.trigger("a");

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
            assertThat(response.getBody()).isEqualTo(outcome);
        }

        @Test
        @DisplayName("trigger skips the role check when login is disabled")
        void triggerTrustsTheLocalOperator() {
            // Single-user deployments have no roles at all; the gate must not lock them out of
            // their
            // own sweeps.
            applicationProperties.getSecurity().setEnableLogin(false);
            Policy p = policy("a", null);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            SweepOutcome outcome = new SweepOutcome(List.of("run-a"), 1, 0, 0, 0, 0);
            when(policyRunner.run(p, SweepKind.USER)).thenReturn(outcome);

            assertThat(controller.trigger("a").getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
            verify(policyManagementAuthority, never()).canTriggerPolicies();
        }

        @Test
        @DisplayName("running a policy over the caller's own files stays open to any member")
        void storedRunIsNotGatedByRole() {
            // Editor enforcement: every member's upload/export runs the team's stored policies on
            // their own documents. Gating this the way the sweep is gated would break the editor.
            applicationProperties.getSecurity().setEnableLogin(true);
            Policy p = policy("a", 1L);
            when(policyStore.get("a")).thenReturn(Optional.of(p));
            when(policyAccessGuard.canAccess(p)).thenReturn(true);
            when(policyRunner.runWith(eq(p), any(), eq(PolicyProgressListener.NOOP), any()))
                    .thenReturn(handle("run-9"));

            ResponseEntity<JobResponse<Void>> response =
                    assertDoesNotThrow(() -> controller.runStoredPolicy("a", new PolicyRunFiles()));

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
            verify(policyManagementAuthority, never()).canTriggerPolicies();
            verify(policyManagementAuthority, never()).canEditPolicies();
        }
    }
}
