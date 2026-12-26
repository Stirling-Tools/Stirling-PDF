package stirling.software.proprietary.policy.engine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.MDC;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.HttpClientErrorException;

import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.job.ResultFile;
import stirling.software.common.service.FileStorage;
import stirling.software.common.service.FileStorage.StoredFile;
import stirling.software.common.service.InternalApiClient;
import stirling.software.common.service.JobOwnershipService;
import stirling.software.common.service.JobQueue;
import stirling.software.common.service.ResourceMonitor;
import stirling.software.common.service.TaskManager;
import stirling.software.common.service.ToolMetadataService;
import stirling.software.common.util.FileReadinessChecker;
import stirling.software.common.util.JobContext;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.util.TempFileRegistry;
import stirling.software.proprietary.failure.PolicyFailureRecorder;
import stirling.software.proprietary.integration.purview.protection.ProtectedPdfDetector;
import stirling.software.proprietary.integration.purview.protection.ProtectedPdfFixtures;
import stirling.software.proprietary.policy.asset.InProcessPolicyAssetStore;
import stirling.software.proprietary.policy.asset.PolicyAssetResolver;
import stirling.software.proprietary.policy.config.FolderAccessGuard;
import stirling.software.proprietary.policy.config.PolicyAccessGuard;
import stirling.software.proprietary.policy.input.FolderInputSource;
import stirling.software.proprietary.policy.ledger.InProcessProcessedLedger;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.PipelineDefinition;
import stirling.software.proprietary.policy.model.PipelineInput;
import stirling.software.proprietary.policy.model.PipelineStep;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.model.PolicyRun;
import stirling.software.proprietary.policy.model.PolicyRunStatus;
import stirling.software.proprietary.policy.output.InlineOutputSink;
import stirling.software.proprietary.policy.output.OutputDelivery;
import stirling.software.proprietary.policy.output.PolicyOutputResolver;
import stirling.software.proprietary.policy.output.PolicyOutputSink;
import stirling.software.proprietary.policy.progress.PolicyProgressListener;
import stirling.software.proprietary.policy.source.InProcessSourceDocCounter;
import stirling.software.proprietary.policy.source.InProcessSourceStore;
import stirling.software.proprietary.policy.source.Source;

import tools.jackson.databind.json.JsonMapper;

/**
 * Tests for {@link PolicyEngine}: async submission runs the pipeline on a virtual thread, registers
 * outputs and progress with {@link TaskManager}, and surfaces terminal state via {@link
 * PolicyRunRegistry}. The step executor and inline sink are real (with mocked collaborators) so the
 * full run path is exercised.
 */
@ExtendWith(MockitoExtension.class)
class PolicyEngineTest {

    private static final String ROTATE = "/api/v1/general/rotate-pdf";
    private static final String COMPRESS = "/api/v1/misc/compress-pdf";

    @Mock private InternalApiClient internalApiClient;
    @Mock private ToolMetadataService toolMetadataService;
    @Mock private TaskManager taskManager;
    @Mock private FileStorage fileStorage;
    @Mock private JobOwnershipService jobOwnershipService;
    @Mock private ResourceMonitor resourceMonitor;
    @Mock private JobQueue jobQueue;
    @Mock private PolicyFailureRecorder failureRecorder;

    @TempDir Path tempDir;

    private final InProcessSourceStore sourceStore = new InProcessSourceStore();
    private final RecordingSink recordingSink = new RecordingSink();
    private PolicyRunRegistry registry;
    private Function<Optional<ProtectedPdfRuns>, PolicyEngine> engineWith;
    private PolicyEngine engine;

    @BeforeEach
    void setUp() {
        ApplicationProperties props = new ApplicationProperties();
        props.getSystem().getTempFileManagement().setBaseTmpDir(tempDir.toString());
        props.getSystem().getTempFileManagement().setPrefix("policy-engine-test-");
        TempFileManager tempFileManager = new TempFileManager(new TempFileRegistry(), props);
        PolicyExecutor executor =
                new PolicyExecutor(
                        internalApiClient,
                        toolMetadataService,
                        tempFileManager,
                        JsonMapper.builder().build(),
                        new ApplicationProperties());
        registry = new PolicyRunRegistry(new ApplicationProperties());
        InlineOutputSink sink = new InlineOutputSink(fileStorage);
        PolicyOutputResolver outputResolver = new PolicyOutputResolver(sourceStore);
        engineWith =
                protectedPdfRuns ->
                        new PolicyEngine(
                                executor,
                                taskManager,
                                registry,
                                failureRecorder,
                                fileStorage,
                                jobOwnershipService,
                                List.of(sink, recordingSink),
                                outputResolver,
                                resourceMonitor,
                                jobQueue,
                                new PolicyAssetResolver(new InProcessPolicyAssetStore()),
                                protectedPdfRuns);
        // Purview protection is off by default, as on a stock server.
        engine = engineWith.apply(Optional.empty());

        // Identity scoping: the run id is the generated UUID unchanged. Lenient because the
        // resume/cancel tests do not submit a run.
        lenient()
                .when(jobOwnershipService.createScopedJobKey(anyString(), any()))
                .thenAnswer(inv -> inv.getArgument(0));
        // Default to running immediately; the queueing test overrides this.
        lenient().when(resourceMonitor.shouldQueueJob(anyInt())).thenReturn(false);
    }

    @ParameterizedTest
    @CsvSource({
        "editor,bob,bob",
        "source,bob,carol",
        "source,,carol",
        "generator,bob,alice",
        "generator,,alice"
    })
    void separatesDocumentOwnershipFromBillingAndTheTriggeringUser(
            String inputKind, String actor, String expectedOwner) throws Exception {
        Source source =
                "source".equals(inputKind)
                        ? new Source("input", "Input", "folder", Map.of(), true, "carol", null)
                        : null;
        PolicyInputs inputs =
                PolicyInputs.of(
                        "generator".equals(inputKind)
                                ? List.of()
                                : List.of(pdf("original", "input.pdf")));
        String[] storedOwner = {null};
        String[] billedUser = {null};
        when(jobOwnershipService.createScopedJobKey(anyString(), any()))
                .thenAnswer(
                        invocation -> invocation.getArgument(1) + ":" + invocation.getArgument(0));
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenAnswer(
                        invocation -> {
                            billedUser[0] = MDC.get("auditPrincipal");
                            return ResponseEntity.ok(pdf("processed", "output.pdf"));
                        });
        when(fileStorage.storeInputStream(any(), anyString()))
                .thenAnswer(
                        invocation -> {
                            storedOwner[0] = JobContext.getOwner();
                            InputStream input = invocation.getArgument(0);
                            assertEquals(
                                    "processed",
                                    new String(
                                            input.readAllBytes(),
                                            java.nio.charset.StandardCharsets.UTF_8));
                            return new StoredFile("output", 9);
                        });
        if (actor != null) {
            MDC.put("auditPrincipal", actor);
        }
        PolicyRun run;
        try {
            run =
                    engine.runPolicy(
                                    policyOwnedBy("alice"),
                                    inputs,
                                    PolicyProgressListener.NOOP,
                                    source,
                                    "document")
                            .completion()
                            .get(10, TimeUnit.SECONDS);
        } finally {
            MDC.remove("auditPrincipal");
        }
        assertEquals(PolicyRunStatus.COMPLETED, run.getStatus());
        assertTrue(run.getRunId().startsWith(expectedOwner + ":"));
        assertEquals(expectedOwner, storedOwner[0]);
        assertEquals("alice", billedUser[0]);
        assertEquals(actor, run.getTriggeringUser());
        verify(taskManager).setMultipleFileResults(eq(run.getRunId()), eq(run.getOutputs()));
    }

    @ParameterizedTest
    @CsvSource({"track,false", "track,true", "consume,false", "consume,true"})
    void unavailableOutputFailsEveryClaimWithoutConsumingFiles(String mode, boolean disabled)
            throws Exception {
        Path input = Files.createDirectory(tempDir.resolve("input"));
        Files.writeString(input.resolve("first.pdf"), "first original");
        Files.writeString(input.resolve("second.pdf"), "second original");
        Source source =
                sourceStore.save(
                        new Source(
                                null,
                                "Input",
                                "folder",
                                Map.of("directory", input.toString(), "mode", mode),
                                true,
                                "source-owner",
                                null));
        String outputId =
                disabled
                        ? sourceStore
                                .save(
                                        new Source(
                                                null,
                                                "Output",
                                                "folder",
                                                Map.of(
                                                        "directory",
                                                        tempDir.resolve("out").toString()),
                                                false,
                                                "owner",
                                                null))
                                .id()
                        : "missing";
        Policy policy =
                new Policy(
                                "p1",
                                "Process",
                                "owner",
                                true,
                                List.of(new PipelineInput(source.id(), null)),
                                List.of(new PipelineStep(ROTATE, Map.of())),
                                OutputSpec.inline())
                        .withOutputIds(List.of(outputId));
        ApplicationProperties properties = new ApplicationProperties();
        properties.getPolicies().setAllowedFolderRoots(List.of(tempDir.toString()));
        FileReadinessChecker readiness = mock(FileReadinessChecker.class);
        when(readiness.isReady(any())).thenReturn(true);
        FolderInputSource folder =
                new FolderInputSource(
                        readiness,
                        new FolderAccessGuard(
                                properties,
                                new RuntimePathConfig(properties),
                                new StandardEnvironment(),
                                sourceStore));
        InProcessProcessedLedger ledger = new InProcessProcessedLedger();
        PolicyRunner runner =
                new PolicyRunner(
                        engine,
                        List.of(folder),
                        sourceStore,
                        new InProcessSourceDocCounter(),
                        ledger,
                        properties,
                        mock(PolicyAccessGuard.class),
                        org.mockito.Mockito.mock(
                                stirling.software.proprietary.security.configuration.ee
                                        .DatabaseLicenseGuard.class),
                        org.mockito.Mockito.mock(PolicyFailureRecorder.class),
                        mock(org.springframework.context.ApplicationEventPublisher.class));

        SweepOutcome outcome = runner.run(policy);

        assertEquals(2, outcome.runIds().size());
        for (String id : outcome.runIds()) {
            assertEquals(PolicyRunStatus.FAILED, engine.getRun(id).getStatus());
            assertEquals(source.id(), engine.getRun(id).getSourceId());
            verify(taskManager).setError(eq(id), anyString());
            verify(failureRecorder)
                    .recordRunFailure(
                            eq(id),
                            any(),
                            eq(source.id()),
                            anyString(),
                            // The source's owner: nobody attended this, and the same person the
                            // job was scoped to below is the one holding the documents.
                            eq("source-owner"),
                            anyString(),
                            any(Throwable.class));
        }
        verify(jobOwnershipService, times(2)).createScopedJobKey(anyString(), eq("source-owner"));
        assertFalse(ledger.anyInFlight(policy.id()));
        assertTrue(runner.quiesced(policy.id()));
        assertEquals("first original", Files.readString(input.resolve("first.pdf")));
        assertEquals("second original", Files.readString(input.resolve("second.pdf")));
        assertTrue(runner.run(policy).runIds().isEmpty());
        verifyNoInteractions(internalApiClient, fileStorage);
    }

    @Test
    void suppliedInputsStillRejectUnavailableDestinationsBeforeCreatingARun() {
        Policy policy = policyOwnedBy("owner").withOutputIds(List.of("missing"));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        engine.runPolicy(
                                policy, PolicyInputs.of(List.of()), PolicyProgressListener.NOOP));
        verifyNoInteractions(taskManager, failureRecorder, internalApiClient);
    }

    @Test
    void submitRunsPipelineToCompletionAndRegistersOutputs() throws Exception {
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        stubEndpoint(ROTATE, pdf("rotated", "rotated.pdf"));
        stubEndpoint(COMPRESS, pdf("compressed", "compressed.pdf"));
        int[] counter = {0};
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenAnswer(
                        inv -> {
                            InputStream is = inv.getArgument(0);
                            long size = is.readAllBytes().length;
                            return new StoredFile("file-" + ++counter[0], size);
                        });

        PolicyRunHandle handle =
                engine.submit(
                        definition(
                                new PipelineStep(ROTATE, Map.of()),
                                new PipelineStep(COMPRESS, Map.of())),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP);

        // The completion future resolves with the final run state, no polling needed.
        String runId = handle.runId();
        PolicyRun run = handle.completion().get(10, TimeUnit.SECONDS);
        assertEquals(PolicyRunStatus.COMPLETED, run.getStatus());
        assertEquals(1, run.getOutputs().size());
        assertEquals("compressed.pdf", run.getOutputs().get(0).getFileName());

        // The run self-registers its results and completion with the job system.
        verify(taskManager).createTask(runId);
        verify(taskManager).setMultipleFileResults(eq(runId), any());
        verify(taskManager).setComplete(runId);
        // Progress notes were written for each step.
        verify(taskManager, atLeastOnce()).addNote(eq(runId), anyString());
    }

    @Test
    void deliversTheRunsFilesToEveryDestination() throws Exception {
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        stubEndpoint(COMPRESS, pdf("compressed", "out.pdf"));

        // Two destinations of a recording sink; each fully reads the (shared) result file, so this
        // also proves the result Resources are re-readable across more than one delivery.
        PipelineDefinition definition =
                new PipelineDefinition(
                        "multi",
                        List.of(new PipelineStep(COMPRESS, Map.of())),
                        List.of(
                                new OutputSpec("record", Map.of("dest", "a")),
                                new OutputSpec("record", Map.of("dest", "b"))));

        PolicyRun run =
                engine.submit(
                                definition,
                                PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                                PolicyProgressListener.NOOP)
                        .completion()
                        .get(10, TimeUnit.SECONDS);

        assertEquals(PolicyRunStatus.COMPLETED, run.getStatus());
        // One result file per destination, and each destination read the same output content.
        assertEquals(2, run.getOutputs().size());
        assertEquals(List.of("a:compressed", "b:compressed"), recordingSink.deliveries());
    }

    @Test
    void submitFailsRunWhenAToolErrors() throws Exception {
        when(toolMetadataService.isMultiInput(ROTATE)).thenReturn(false);
        when(internalApiClient.post(eq(ROTATE), any())).thenThrow(new RuntimeException("boom"));

        PolicyRunHandle handle =
                engine.submit(
                        definition(new PipelineStep(ROTATE, Map.of())),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP);

        String runId = handle.runId();
        PolicyRun run = handle.completion().get(10, TimeUnit.SECONDS);
        assertEquals(PolicyRunStatus.FAILED, run.getStatus());
        verify(taskManager).setError(eq(runId), anyString());
        verify(taskManager, never()).setComplete(runId);
        // A failed run is recorded durably, so an admin can see it after the in-memory run expires.
        verify(failureRecorder)
                .recordRunFailure(
                        eq(runId), any(), any(), any(), any(), anyString(), any(Throwable.class));
    }

    @Test
    void recordsWhichSourceFedAFailedRun() throws Exception {
        // The source is threaded onto the run so an unattended failure is attributable: there is no
        // user to name for a file that arrived from a bucket. The actor is asserted null rather
        // than
        // any(): a loose matcher here is what let the owner be recorded as the actor unnoticed.
        when(toolMetadataService.isMultiInput(ROTATE)).thenReturn(false);
        when(internalApiClient.post(eq(ROTATE), any())).thenThrow(new RuntimeException("boom"));

        PolicyRunHandle handle =
                engine.runPolicy(
                        policyOwnedBy("owner"),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP,
                        new Source(
                                "src-s3-invoices",
                                "Input",
                                "folder",
                                Map.of(),
                                true,
                                "carol",
                                null),
                        "file-hash-1");
        handle.completion().get(10, TimeUnit.SECONDS);

        verify(failureRecorder)
                .recordRunFailure(
                        anyString(),
                        any(),
                        eq("src-s3-invoices"),
                        eq("file-hash-1"),
                        eq("carol"),
                        anyString(),
                        any(Throwable.class));
    }

    @Test
    void anAttendedFailureIsRecordedAgainstWhoTriggeredItNotThePolicysOwner() throws Exception {
        // Bob runs Alice's shared policy on his own upload and it fails. The row must name Bob: he
        // is the one whose browser holds the document, and a member's read scope narrows to their
        // own rows, so filing it under Alice hides it from the only person who can act on it.
        when(toolMetadataService.isMultiInput(ROTATE)).thenReturn(false);
        when(internalApiClient.post(eq(ROTATE), any())).thenThrow(new RuntimeException("boom"));

        MDC.put("auditPrincipal", "bob"); // the request thread's acting user
        try {
            engine.runPolicy(
                            policyOwnedBy("alice"),
                            PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                            PolicyProgressListener.NOOP,
                            null,
                            "bob-doc-1")
                    .completion()
                    .get(10, TimeUnit.SECONDS);
        } finally {
            MDC.remove("auditPrincipal");
        }

        verify(failureRecorder)
                .recordRunFailure(
                        anyString(),
                        any(),
                        isNull(),
                        eq("bob-doc-1"),
                        eq("bob"),
                        anyString(),
                        any(Throwable.class));
    }

    @Test
    void anUnattendedFailureIsFiledUnderTheDocumentsOwnerWhileStillBillingThePolicysOwner()
            throws Exception {
        // Two identities on purpose, pinned at once: usage is charged to the policy's owner (MDC
        // audit principal on the worker), the failure filed under whoever owns the document.
        when(toolMetadataService.isMultiInput(ROTATE)).thenReturn(false);
        String[] principalAtDispatch = {"<none>"};
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenAnswer(
                        invocation -> {
                            principalAtDispatch[0] = MDC.get("auditPrincipal");
                            throw new RuntimeException("boom");
                        });

        // No MDC and no security context: exactly a trigger-fired sweep.
        engine.runPolicy(
                        policyOwnedBy("alice"),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP,
                        new Source(
                                "src-watched-folder",
                                "Input",
                                "folder",
                                Map.of(),
                                true,
                                "carol",
                                null),
                        "file-hash-1")
                .completion()
                .get(10, TimeUnit.SECONDS);

        assertEquals("alice", principalAtDispatch[0], "billing must still be the policy owner");
        verify(failureRecorder)
                .recordRunFailure(
                        anyString(),
                        any(),
                        eq("src-watched-folder"),
                        eq("file-hash-1"),
                        eq("carol"),
                        anyString(),
                        any(Throwable.class));
    }

    @Test
    void anAdHocFailureIsRecordedAgainstTheSubmittingUser() throws Exception {
        // An ad-hoc run has no stored policy, so the submitter is both payer and actor. Asserted so
        // the two entry points cannot drift apart.
        when(toolMetadataService.isMultiInput(ROTATE)).thenReturn(false);
        when(internalApiClient.post(eq(ROTATE), any())).thenThrow(new RuntimeException("boom"));

        MDC.put("auditPrincipal", "bob");
        try {
            engine.submit(
                            definition(new PipelineStep(ROTATE, Map.of())),
                            PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                            PolicyProgressListener.NOOP)
                    .completion()
                    .get(10, TimeUnit.SECONDS);
        } finally {
            MDC.remove("auditPrincipal");
        }

        verify(failureRecorder)
                .recordRunFailure(
                        anyString(),
                        any(),
                        any(),
                        any(),
                        eq("bob"),
                        anyString(),
                        any(Throwable.class));
    }

    @Test
    void aRunRefusedAtAdmissionIsRecordedAgainstWhoeverTriggeredIt() throws Exception {
        // The queue-full path records its own row, and it is attended: the user is still holding
        // the
        // document, so it must reach them rather than landing as an ownerless incident.
        when(resourceMonitor.shouldQueueJob(anyInt())).thenReturn(true);
        CompletableFuture<Object> rejected = new CompletableFuture<>();
        rejected.completeExceptionally(new RuntimeException("Job queue full"));
        doReturn(rejected).when(jobQueue).queueJob(anyString(), anyInt(), any(), anyLong());

        MDC.put("auditPrincipal", "bob");
        try {
            engine.runPolicy(
                    policyOwnedBy("alice"),
                    PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                    PolicyProgressListener.NOOP,
                    null,
                    "bob-doc-1");
        } finally {
            MDC.remove("auditPrincipal");
        }

        verify(failureRecorder)
                .recordRunFailureAs(any(), anyString(), any(), isNull(), eq("bob"), anyString());
    }

    @Test
    void recordingAFailureNeverChangesTheRunsOutcome() throws Exception {
        // Recording is best-effort: losing the incident row is bad, but turning a classified
        // failure
        // into a different, confusing failure is worse.
        when(toolMetadataService.isMultiInput(ROTATE)).thenReturn(false);
        when(internalApiClient.post(eq(ROTATE), any())).thenThrow(new RuntimeException("boom"));
        doThrow(new RuntimeException("event store unavailable"))
                .when(failureRecorder)
                .recordRunFailure(
                        anyString(), any(), any(), any(), any(), anyString(), any(Throwable.class));

        PolicyRunHandle handle =
                engine.submit(
                        definition(new PipelineStep(ROTATE, Map.of())),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP);
        PolicyRun run = handle.completion().get(10, TimeUnit.SECONDS);

        assertEquals(PolicyRunStatus.FAILED, run.getStatus());
        // The original failure message survives, rather than being replaced by the store's.
        assertTrue(run.getError().contains("boom"));
    }

    @Test
    void withPurviewOffRunsNeverInspectProtection() throws Exception {
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenReturn(ResponseEntity.ok(pdf(ProtectedPdfFixtures.plain(), "locked.pdf")));
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenReturn(new StoredFile("result", 7L));

        try (MockedStatic<ProtectedPdfDetector> detector = mockStatic(ProtectedPdfDetector.class)) {
            PolicyRun run =
                    engine.runPolicy(
                                    policyOwnedBy("alice"),
                                    PolicyInputs.of(
                                            List.of(
                                                    pdf(
                                                            ProtectedPdfFixtures.passwordProtected(
                                                                    ""),
                                                            "locked.pdf"))),
                                    PolicyProgressListener.NOOP)
                            .completion()
                            .get(10, TimeUnit.SECONDS);

            assertEquals(PolicyRunStatus.COMPLETED, run.getStatus(), run.getError());
            detector.verifyNoInteractions();
        }
        verify(internalApiClient).post(eq(ROTATE), any());
    }

    @Test
    void withPurviewOnAPasswordProtectedUploadFailsBeforeAToolCanDropItsProtection()
            throws Exception {
        engine = engineWith.apply(Optional.of(ProtectedPdfRunsFixtures.noAccounts()));
        lenient()
                .when(internalApiClient.post(eq(ROTATE), any()))
                .thenReturn(ResponseEntity.ok(pdf(ProtectedPdfFixtures.plain(), "locked.pdf")));
        lenient()
                .when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenReturn(new StoredFile("unprotected", 7L));

        PolicyRun run =
                engine.runPolicy(
                                policyOwnedBy("alice"),
                                PolicyInputs.of(
                                        List.of(
                                                pdf(
                                                        ProtectedPdfFixtures.passwordProtected(""),
                                                        "locked.pdf"))),
                                PolicyProgressListener.NOOP)
                        .completion()
                        .get(10, TimeUnit.SECONDS);

        assertEquals(PolicyRunStatus.FAILED, run.getStatus());
        assertTrue(run.getError().contains("password-protected"), run.getError());
        verify(internalApiClient, never()).post(anyString(), any());
    }

    @Test
    void successfulRunRecordsNoFailureEvent() throws Exception {
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        stubEndpoint(ROTATE, pdf("rotated", "rotated.pdf"));
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenReturn(new StoredFile("file-1", 7L));

        engine.submit(
                        definition(new PipelineStep(ROTATE, Map.of())),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP)
                .completion()
                .get(10, TimeUnit.SECONDS);

        verifyNoInteractions(failureRecorder);
    }

    @Test
    void runBlockedByUsageLimit_surfacesErrorCodeAndSubscribed() throws Exception {
        // A downstream tool call gets a 402 entitlement block. The run fails, but its errorCode +
        // subscribed are taken from the 402 body so the client can pop the right usage-limit modal
        // (the policy 402 happens server-side, out of reach of the apiClient interceptor).
        when(toolMetadataService.isMultiInput(ROTATE)).thenReturn(false);
        String body = "{\"error\":\"PAYG_LIMIT_REACHED\",\"subscribed\":true}";
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenThrow(
                        HttpClientErrorException.create(
                                HttpStatus.PAYMENT_REQUIRED,
                                "Payment Required",
                                HttpHeaders.EMPTY,
                                body.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                                java.nio.charset.StandardCharsets.UTF_8));

        PolicyRun run =
                engine.submit(
                                definition(new PipelineStep(ROTATE, Map.of())),
                                PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                                PolicyProgressListener.NOOP)
                        .completion()
                        .get(10, TimeUnit.SECONDS);

        assertEquals(PolicyRunStatus.FAILED, run.getStatus());
        assertEquals("PAYG_LIMIT_REACHED", run.getErrorCode());
        assertEquals(Boolean.TRUE, run.getErrorSubscribed());
        verify(taskManager).putMetadata(run.getRunId(), "errorCode", "PAYG_LIMIT_REACHED");
        verify(taskManager).putMetadata(run.getRunId(), "errorSubscribed", "true");
    }

    @Test
    void runPolicyExecutesThePolicysPipeline() throws Exception {
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        stubEndpoint(ROTATE, pdf("rotated", "rotated.pdf"));
        int[] counter = {0};
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenAnswer(
                        inv -> {
                            InputStream is = inv.getArgument(0);
                            return new StoredFile("file-" + ++counter[0], is.readAllBytes().length);
                        });

        Policy policy =
                new Policy(
                        "p1",
                        "rotate",
                        "owner",
                        true,
                        List.of(),
                        List.of(new PipelineStep(ROTATE, Map.of())),
                        OutputSpec.inline());

        PolicyRunHandle handle =
                engine.runPolicy(
                        policy,
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP);

        PolicyRun run = handle.completion().get(10, TimeUnit.SECONDS);
        assertEquals(PolicyRunStatus.COMPLETED, run.getStatus());
        verify(internalApiClient).post(eq(ROTATE), any());
    }

    @Test
    void runPolicyDispatchesToolCallsAsTheOwner() throws Exception {
        // Billing-attribution regression: the pipeline runs on a background worker thread, but the
        // policy owner must be propagated as the audit principal so InternalApiClient (and thus
        // PAYG) attributes each tool call to the owner — not the INTERNAL_API_USER fallback.
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        int[] counter = {0};
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenAnswer(
                        inv ->
                                new StoredFile(
                                        "file-" + ++counter[0],
                                        ((InputStream) inv.getArgument(0)).readAllBytes().length));

        String[] principalAtDispatch = {"<none>"};
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenAnswer(
                        inv -> {
                            principalAtDispatch[0] = MDC.get("auditPrincipal");
                            return ResponseEntity.ok(pdf("rotated", "rotated.pdf"));
                        });

        Policy policy =
                new Policy(
                        "p1",
                        "rotate",
                        "alice",
                        true,
                        List.of(),
                        List.of(new PipelineStep(ROTATE, Map.of())),
                        OutputSpec.inline());

        engine.runPolicy(
                        policy,
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP)
                .completion()
                .get(10, TimeUnit.SECONDS);

        assertEquals("alice", principalAtDispatch[0]);
    }

    @Test
    void runPolicyBillsTheTriggeringUserWhenThePolicyIsUnowned() throws Exception {
        // Regression: an unowned policy (the seeded Classification policy) must bill the triggering
        // user, not a null principal that reverts its tool sub-steps to the team-less
        // INTERNAL_API_USER and draws a usage-limit 402.
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        int[] counter = {0};
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenAnswer(
                        inv ->
                                new StoredFile(
                                        "file-" + ++counter[0],
                                        ((InputStream) inv.getArgument(0)).readAllBytes().length));

        String[] principalAtDispatch = {"<none>"};
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenAnswer(
                        inv -> {
                            principalAtDispatch[0] = MDC.get("auditPrincipal");
                            return ResponseEntity.ok(pdf("rotated", "rotated.pdf"));
                        });

        Policy unowned =
                new Policy(
                        "p1",
                        "rotate",
                        null, // unowned, like the seeded Classification policy
                        true,
                        List.of(),
                        List.of(new PipelineStep(ROTATE, Map.of())),
                        OutputSpec.inline());

        MDC.put("auditPrincipal", "bob"); // the user whose upload triggered the run
        try {
            engine.runPolicy(
                            unowned,
                            PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                            PolicyProgressListener.NOOP)
                    .completion()
                    .get(10, TimeUnit.SECONDS);
        } finally {
            MDC.remove("auditPrincipal");
        }

        assertEquals("bob", principalAtDispatch[0]);
    }

    @Test
    void adHocRunDispatchesToolCallsAsTheSubmittingUser() throws Exception {
        // Ad-hoc runs (no stored policy) bill whoever kicked them off; the principal is captured on
        // the request thread (here simulated via MDC) and re-established on the worker thread.
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        int[] counter = {0};
        when(fileStorage.storeInputStream(any(InputStream.class), anyString()))
                .thenAnswer(
                        inv ->
                                new StoredFile(
                                        "file-" + ++counter[0],
                                        ((InputStream) inv.getArgument(0)).readAllBytes().length));

        String[] principalAtDispatch = {"<none>"};
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenAnswer(
                        inv -> {
                            principalAtDispatch[0] = MDC.get("auditPrincipal");
                            return ResponseEntity.ok(pdf("rotated", "rotated.pdf"));
                        });

        MDC.put("auditPrincipal", "bob"); // the request thread's audit principal
        try {
            engine.submit(
                            definition(new PipelineStep(ROTATE, Map.of())),
                            PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                            PolicyProgressListener.NOOP)
                    .completion()
                    .get(10, TimeUnit.SECONDS);
        } finally {
            MDC.remove("auditPrincipal");
        }

        assertEquals("bob", principalAtDispatch[0]);
    }

    @Test
    void runIsQueuedUnderResourcePressure() {
        when(resourceMonitor.shouldQueueJob(anyInt())).thenReturn(true);
        // Returning an already-completed future keeps the run parked: the queued work (which would
        // start the run) is never executed by this mock, so it stays PENDING.
        doReturn(CompletableFuture.completedFuture(null))
                .when(jobQueue)
                .queueJob(anyString(), anyInt(), any(), anyLong());

        PolicyRunHandle handle =
                engine.submit(
                        definition(new PipelineStep(ROTATE, Map.of())),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP);

        verify(jobQueue).queueJob(eq(handle.runId()), anyInt(), any(), anyLong());
        assertEquals(PolicyRunStatus.PENDING, registry.get(handle.runId()).getStatus());
    }

    @Test
    void runRejectedWhenQueueFullCarriesTransientErrorCode() {
        when(resourceMonitor.shouldQueueJob(anyInt())).thenReturn(true);
        // Admission rejected (queue full): the queued future completes exceptionally.
        CompletableFuture<Object> rejected = new CompletableFuture<>();
        rejected.completeExceptionally(
                new RuntimeException("Job queue full, please try again later"));
        doReturn(rejected).when(jobQueue).queueJob(anyString(), anyInt(), any(), anyLong());

        PolicyRunHandle handle =
                engine.submit(
                        definition(new PipelineStep(ROTATE, Map.of())),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP);

        PolicyRun run = registry.get(handle.runId());
        assertEquals(PolicyRunStatus.FAILED, run.getStatus());
        // Tagged transient so the client backs off and retries instead of hard-failing.
        assertEquals("POLICY_QUEUE_FULL", run.getErrorCode());
    }

    @Test
    void resumeIsNotYetImplemented() {
        assertThrows(UnsupportedOperationException.class, () -> engine.resume("any", List.of()));
    }

    @Test
    void cancelUnknownRunReturnsFalse() {
        assertFalse(engine.cancel("does-not-exist"));
    }

    @Test
    void cancellingARunRecordsNoFailureEvent() throws Exception {
        // A cancellation is an intended outcome, not an incident. Recording one would put a row in
        // front of an admin describing something a user deliberately did.
        //
        // The cancel happens while the tool call is in flight, held on a latch: an earlier version
        // of this test awaited completion first, and cancel() on a finished run is a documented
        // no-op, so it asserted nothing.
        when(toolMetadataService.isMultiInput(anyString())).thenReturn(false);
        when(toolMetadataService.shouldUnpackZipResponse(anyString())).thenReturn(false);
        CountDownLatch toolEntered = new CountDownLatch(1);
        CountDownLatch releaseTool = new CountDownLatch(1);
        when(internalApiClient.post(eq(ROTATE), any()))
                .thenAnswer(
                        invocation -> {
                            toolEntered.countDown();
                            assertTrue(
                                    releaseTool.await(10, TimeUnit.SECONDS),
                                    "test never released the tool call");
                            return ResponseEntity.ok(pdf("rotated", "rotated.pdf"));
                        });
        // No storage stub on purpose: a cancelled run must not deliver, so nothing may
        // reach file storage - if delivery regresses, the missing stub fails this loudly.

        PolicyRunHandle handle =
                engine.submit(
                        definition(new PipelineStep(ROTATE, Map.of())),
                        PolicyInputs.of(List.of(pdf("input", "input.pdf"))),
                        PolicyProgressListener.NOOP);
        assertTrue(toolEntered.await(10, TimeUnit.SECONDS), "run never reached the tool call");
        assertTrue(engine.cancel(handle.runId()), "cancel was a no-op, so this asserts nothing");
        releaseTool.countDown();
        handle.completion().get(10, TimeUnit.SECONDS);

        verifyNoInteractions(failureRecorder);
    }

    // --- helpers ---

    private static PipelineDefinition definition(PipelineStep... steps) {
        return new PipelineDefinition("test", List.of(steps), OutputSpec.inline());
    }

    private static Policy policyOwnedBy(String owner) {
        return new Policy(
                "p1",
                "rotate",
                owner,
                true,
                List.of(),
                List.of(new PipelineStep(ROTATE, Map.of())),
                OutputSpec.inline());
    }

    private void stubEndpoint(String endpoint, Resource body) {
        when(internalApiClient.post(eq(endpoint), any())).thenReturn(ResponseEntity.ok(body));
    }

    private static ByteArrayResource pdf(String content, String filename) {
        return pdf(content.getBytes(), filename);
    }

    private static ByteArrayResource pdf(byte[] content, String filename) {
        return new ByteArrayResource(content) {
            @Override
            public String getFilename() {
                return filename;
            }
        };
    }

    /**
     * A test output sink (type "record") that fully reads each delivered file and records
     * "{dest}:{content}" per file, so a test can assert the run was delivered to every destination.
     */
    private static final class RecordingSink implements PolicyOutputSink {

        private final List<String> deliveries = new ArrayList<>();

        List<String> deliveries() {
            return deliveries;
        }

        @Override
        public String type() {
            return "record";
        }

        @Override
        public boolean supports(OutputSpec spec) {
            return spec != null && "record".equals(spec.type());
        }

        @Override
        public List<ResultFile> deliver(
                OutputDelivery delivery, List<Resource> outputs, OutputSpec spec)
                throws IOException {
            String dest = String.valueOf(spec.options().get("dest"));
            List<ResultFile> results = new ArrayList<>();
            for (Resource file : outputs) {
                byte[] bytes;
                try (InputStream is = file.getInputStream()) {
                    bytes = is.readAllBytes();
                }
                deliveries.add(dest + ":" + new String(bytes));
                results.add(
                        ResultFile.builder()
                                .fileId("rec-" + dest)
                                .fileName(dest + "/" + file.getFilename())
                                .contentType("application/pdf")
                                .fileSize(bytes.length)
                                .build());
            }
            return results;
        }
    }
}
