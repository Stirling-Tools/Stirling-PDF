package stirling.software.proprietary.policy.engine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.file.NoSuchFileException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.core.io.ByteArrayResource;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.proprietary.failure.FailureKind;
import stirling.software.proprietary.failure.PolicyFailureRecorder;
import stirling.software.proprietary.policy.config.FolderAccessDeniedException;
import stirling.software.proprietary.policy.config.PolicyAccessGuard;
import stirling.software.proprietary.policy.config.PolicyManagementAuthority;
import stirling.software.proprietary.policy.input.FolderInputSource;
import stirling.software.proprietary.policy.input.ResolveContext;
import stirling.software.proprietary.policy.input.ResolvedInput;
import stirling.software.proprietary.policy.ledger.InProcessProcessedLedger;
import stirling.software.proprietary.policy.ledger.ProcessedLedger;
import stirling.software.proprietary.policy.model.InputSpec;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.PipelineInput;
import stirling.software.proprietary.policy.model.PipelineStep;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.model.PolicyRun;
import stirling.software.proprietary.policy.model.PolicyRunStatus;
import stirling.software.proprietary.policy.progress.PolicyProgressListener;
import stirling.software.proprietary.policy.source.EditorSource;
import stirling.software.proprietary.policy.source.InProcessSourceDocCounter;
import stirling.software.proprietary.policy.source.InProcessSourceStore;
import stirling.software.proprietary.policy.source.Source;
import stirling.software.proprietary.policy.source.SourceDocCounter;
import stirling.software.proprietary.policy.source.SourceStore;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import software.amazon.awssdk.awscore.exception.AwsErrorDetails;
import software.amazon.awssdk.services.s3.model.S3Exception;

/**
 * Tests for {@link PolicyRunner}: the one place that turns a policy's sources into runs, and the
 * orchestrator of ledger hygiene (presence stamping + cleanup on complete FULL sweeps).
 */
@ExtendWith(MockitoExtension.class)
class PolicyRunnerTest {

    @Mock private PolicyEngine policyEngine;
    @Mock private ApplicationEventPublisher eventPublisher;

    @Mock
    private stirling.software.proprietary.security.configuration.ee.DatabaseLicenseGuard
            databaseLicenseGuard;

    @Mock private FolderInputSource folderSource;
    @Mock private ProcessedLedger processedLedger;

    private final SourceStore sourceStore = new InProcessSourceStore();
    private final InProcessSourceDocCounter docCounter = new InProcessSourceDocCounter();
    private PolicyRunner runner;

    @BeforeEach
    void setUp() throws IOException {
        lenient().when(folderSource.resolve(any(Source.class), any(), any())).thenCallRealMethod();
        runner =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        docCounter,
                        processedLedger,
                        new ApplicationProperties(),
                        reachableOwners(),
                        databaseLicenseGuard,
                        mock(PolicyFailureRecorder.class),
                        eventPublisher);
    }

    @Test
    void unlicensedDatabaseDoesNotClaimOrProcessSourceFiles() {
        when(databaseLicenseGuard.requiresActivation()).thenReturn(true);
        runner.run(policy(List.of(InputSpec.folder("/in"))));
        verifyNoInteractions(folderSource, policyEngine, processedLedger);
    }

    @Test
    void anUnreadableFolderIsRecordedForItsOwnerWithoutItsPath() throws Exception {
        // The detail is read by the whole team's reviewers, not only the folder's owner, and a
        // filesystem exception's message leads with the folder's location on the operator's disk.
        PolicyFailureRecorder recorder = mock(PolicyFailureRecorder.class);
        PolicyRunner recording =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        docCounter,
                        processedLedger,
                        new ApplicationProperties(),
                        reachableOwners(),
                        databaseLicenseGuard,
                        recorder,
                        eventPublisher);
        InputSpec spec = InputSpec.folder("/Users/carol/Payroll");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenThrow(
                        new NoSuchFileException(
                                "/Users/carol/Payroll", null, "input directory does not exist"));

        recording.run(policy);

        ArgumentCaptor<String> detail = ArgumentCaptor.forClass(String.class);
        verify(recorder)
                .recordRunFailureAs(
                        eq(FailureKind.SOURCE_UNREADABLE),
                        any(),
                        eq("p1"),
                        any(),
                        eq("owner"),
                        detail.capture());
        assertEquals("input directory does not exist", detail.getValue());
        assertFalse(detail.getValue().contains("/Users/carol"));
    }

    @Test
    void aFolderTheServerNoLongerPermitsIsRecordedWithoutNamingIt() throws Exception {
        // Locked down is one of the three ways a folder stops being readable, and the guard's own
        // message leads with the path, which is not for the team's reviewers to read.
        PolicyFailureRecorder recorder = mock(PolicyFailureRecorder.class);
        PolicyRunner recording =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        docCounter,
                        processedLedger,
                        new ApplicationProperties(),
                        reachableOwners(),
                        databaseLicenseGuard,
                        recorder,
                        eventPublisher);
        InputSpec spec = InputSpec.folder("/Users/carol/Payroll");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenThrow(
                        new FolderAccessDeniedException(
                                "/Users/carol/Payroll is outside policies.allowedFolderRoots"));

        recording.run(policy);

        ArgumentCaptor<String> detail = ArgumentCaptor.forClass(String.class);
        verify(recorder)
                .recordRunFailureAs(
                        eq(FailureKind.SOURCE_UNREADABLE),
                        any(),
                        eq("p1"),
                        any(),
                        eq("owner"),
                        detail.capture());
        assertFalse(detail.getValue().contains("/Users/carol"));
    }

    @Test
    void anUnreadableFolderIsFiledUnderTheSourcesOwnerNotThePolicys() throws Exception {
        // A team policy can be bound to a folder somebody else set up. The row goes to the person
        // who can fix the folder, as a document's failure in it would.
        PolicyFailureRecorder recorder = mock(PolicyFailureRecorder.class);
        PolicyRunner recording =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        docCounter,
                        processedLedger,
                        new ApplicationProperties(),
                        reachableOwners(),
                        databaseLicenseGuard,
                        recorder,
                        eventPublisher);
        InputSpec spec = InputSpec.folder("/Users/dave/Inbox");
        Source daves =
                sourceStore.save(
                        new Source(null, "src", spec.type(), spec.options(), true, "dave", null));
        Policy policy = policyReferencing(List.of(daves.id()));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any())).thenThrow(new IOException("mount gone"));

        recording.run(policy);

        verify(recorder)
                .recordRunFailureAs(
                        eq(FailureKind.SOURCE_UNREADABLE),
                        any(),
                        eq("p1"),
                        eq(daves.id()),
                        eq("dave"),
                        any());
    }

    @Test
    void aSourceThatBlowsUpIsNotCalledAnUnreadableFolder() throws Exception {
        // A bug in a source, or a bucket's SDK error, is a RuntimeException. Recording it would
        // tell the owner their folder cannot be read when nothing about the folder changed.
        PolicyFailureRecorder recorder = mock(PolicyFailureRecorder.class);
        PolicyRunner recording =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        docCounter,
                        processedLedger,
                        new ApplicationProperties(),
                        reachableOwners(),
                        databaseLicenseGuard,
                        recorder,
                        eventPublisher);
        InputSpec spec = InputSpec.folder("/Users/carol/Payroll");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any())).thenThrow(new IllegalStateException("boom"));

        recording.run(policy);

        verifyNoInteractions(recorder);
    }

    @Test
    void aSourceThatStaysUnresolvableWarnsOnceUntilItRecovers() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenThrow(new IllegalArgumentException("Unknown or inaccessible storage folder"))
                .thenThrow(new IllegalArgumentException("Unknown or inaccessible storage folder"))
                .thenReturn(List.of())
                .thenThrow(new IllegalArgumentException("Unknown or inaccessible storage folder"));
        Logger runnerLogger = (Logger) LoggerFactory.getLogger(PolicyRunner.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        runnerLogger.addAppender(appender);
        try {
            for (int sweep = 0; sweep < 4; sweep++) {
                runner.run(policy);
            }
        } finally {
            runnerLogger.detachAppender(appender);
        }

        long warnings =
                appender.list.stream()
                        .filter(e -> e.getLevel() == Level.WARN)
                        .filter(e -> e.getFormattedMessage().startsWith("Failed to resolve source"))
                        .count();
        assertEquals(2, warnings);
    }

    @Test
    void s3ErrorsThatDifferOnlyByRequestIdWarnOnce() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenThrow(accessDenied("7GV1A"))
                .thenThrow(accessDenied("9QXZ2"))
                .thenThrow(accessDenied("K3PL8"));
        Logger runnerLogger = (Logger) LoggerFactory.getLogger(PolicyRunner.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        runnerLogger.addAppender(appender);
        try {
            for (int sweep = 0; sweep < 3; sweep++) {
                runner.run(policy);
            }
        } finally {
            runnerLogger.detachAppender(appender);
        }

        long warnings =
                appender.list.stream()
                        .filter(e -> e.getLevel() == Level.WARN)
                        .filter(e -> e.getFormattedMessage().startsWith("Failed to resolve source"))
                        .count();
        assertEquals(1, warnings);
    }

    private static S3Exception accessDenied(String requestId) {
        return (S3Exception)
                S3Exception.builder()
                        .statusCode(403)
                        .requestId(requestId)
                        .awsErrorDetails(
                                AwsErrorDetails.builder()
                                        .serviceName("S3")
                                        .errorCode("AccessDenied")
                                        .errorMessage("Access Denied")
                                        .build())
                        .build();
    }

    @Test
    void runsOnceWithNoFilesWhenThePolicyHasNoSources() {
        Policy policy = policy(List.of());
        when(policyEngine.runPolicy(eq(policy), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", new CompletableFuture<>()));

        runner.run(policy);

        ArgumentCaptor<PolicyInputs> inputs = ArgumentCaptor.forClass(PolicyInputs.class);
        verify(policyEngine).runPolicy(eq(policy), inputs.capture(), any(), any(), any(), any());
        assertTrue(inputs.getValue().primary().isEmpty());
        // Ledger hygiene still runs: rows recorded for a generator policy's folder outputs
        // are pruned by its own sweeps rather than accumulating until the policy is deleted.
        verify(processedLedger).deleteUnseen(eq("p1"), anyLong());
    }

    @Test
    void reportsWhatTheSweepSkippedSoAnEmptyTriggerExplainsItself() throws Exception {
        InProcessProcessedLedger ledger = new InProcessProcessedLedger();
        PolicyRunner reporting =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        new InProcessSourceDocCounter(),
                        ledger,
                        new ApplicationProperties(),
                        reachableOwners(),
                        org.mockito.Mockito.mock(
                                stirling.software.proprietary.security.configuration.ee
                                        .DatabaseLicenseGuard.class),
                        org.mockito.Mockito.mock(PolicyFailureRecorder.class),
                        eventPublisher);
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        // One file already processed at its current version, one parked by a failed run.
        ledger.claim("p1", "/in/done.pdf", "g1", null);
        ledger.settle("p1", "/in/done.pdf", "g1", null, true);
        ledger.claim("p1", "/in/failed.pdf", "g2", null);
        ledger.settle("p1", "/in/failed.pdf", "g2", null, false);
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenAnswer(
                        invocation -> {
                            ResolveContext ctx = invocation.getArgument(1);
                            ctx.reportPresent(List.of("/in/done.pdf", "/in/failed.pdf"));
                            // Both are at their settled versions, so neither claims.
                            return List.of();
                        });

        SweepOutcome outcome = reporting.run(policy);

        assertTrue(outcome.runIds().isEmpty());
        assertEquals(2, outcome.filesListed());
        assertEquals(1, outcome.alreadyProcessed());
        assertEquals(1, outcome.parked());
        assertEquals(0, outcome.inFlight());
    }

    @Test
    void pullsEverySourceAndRunsOnePerUnitOfWork() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenReturn(
                        List.of(
                                ResolvedInput.of(PolicyInputs.of(List.of())),
                                ResolvedInput.of(PolicyInputs.of(List.of()))));
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", new CompletableFuture<>()));

        runner.run(policy);

        verify(policyEngine, times(2)).runPolicy(eq(policy), any(), any(), any(), any(), any());
    }

    @Test
    void feedsEachUnitsCompletionHookTheRunOutcome() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        AtomicBoolean outcome = new AtomicBoolean(false);
        ResolvedInput unit = new ResolvedInput(PolicyInputs.of(List.of()), null, outcome::set);
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any())).thenReturn(List.of(unit));
        CompletableFuture<PolicyRun> completion = new CompletableFuture<>();
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", completion));

        runner.run(policy);

        PolicyRun run = mock(PolicyRun.class);
        when(run.getStatus()).thenReturn(PolicyRunStatus.COMPLETED);
        completion.complete(run);

        assertTrue(outcome.get());
    }

    @Test
    void theBatchNotificationWaitsForEverySettlementHook() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        AtomicInteger settled = new AtomicInteger();
        AtomicInteger settledAtNotification = new AtomicInteger();
        ResolvedInput unit =
                new ResolvedInput(
                        PolicyInputs.of(List.of()), null, success -> settled.incrementAndGet());
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any())).thenReturn(List.of(unit, unit));
        CompletableFuture<PolicyRun> first = new CompletableFuture<>();
        CompletableFuture<PolicyRun> second = new CompletableFuture<>();
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r1", first), new PolicyRunHandle("r2", second));
        doAnswer(
                        invocation -> {
                            settledAtNotification.set(settled.get());
                            return null;
                        })
                .when(eventPublisher)
                .publishEvent(any(SourceBatchSettledEvent.class));
        runner.run(policy);
        PolicyRun run = mock(PolicyRun.class);
        when(run.getStatus()).thenReturn(PolicyRunStatus.COMPLETED);

        first.complete(run);
        verifyNoInteractions(eventPublisher);
        second.complete(run);

        assertEquals(2, settledAtNotification.get());
        verify(eventPublisher)
                .publishEvent(
                        new SourceBatchSettledEvent(
                                policy.id(), policy.inputs().getFirst().sourceId()));
    }

    @ParameterizedTest
    @EnumSource(
            value = PolicyRunStatus.class,
            names = {"COMPLETED", "FAILED"})
    void exceptionalRunsDoNotSuppressBatchProgress(PolicyRunStatus status) throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        AtomicInteger settled = new AtomicInteger();
        ResolvedInput unit =
                new ResolvedInput(
                        PolicyInputs.of(List.of()), null, success -> settled.incrementAndGet());
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any())).thenReturn(List.of(unit, unit, unit));
        CompletableFuture<PolicyRun> first = new CompletableFuture<>();
        CompletableFuture<PolicyRun> second = new CompletableFuture<>();
        CompletableFuture<PolicyRun> third = new CompletableFuture<>();
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(
                        new PolicyRunHandle("r1", first),
                        new PolicyRunHandle("r2", second),
                        new PolicyRunHandle("r3", third));
        runner.run(policy);
        PolicyRun run = mock(PolicyRun.class);
        when(run.getStatus()).thenReturn(status);

        first.completeExceptionally(new IllegalStateException("first run interrupted"));
        verifyNoInteractions(eventPublisher);
        second.complete(run);
        verifyNoInteractions(eventPublisher);
        third.completeExceptionally(new IllegalStateException("last run interrupted"));

        assertEquals(3, settled.get());
        verify(eventPublisher)
                .publishEvent(
                        new SourceBatchSettledEvent(
                                policy.id(), policy.inputs().getFirst().sourceId()));
    }

    @ParameterizedTest
    @EnumSource(
            value = PolicyRunStatus.class,
            names = {"COMPLETED", "FAILED"})
    void aThrowingSettlementHookDoesNotSuppressOtherBatchProgress(PolicyRunStatus status)
            throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        ResolvedInput unsettled =
                new ResolvedInput(
                        PolicyInputs.of(List.of()),
                        null,
                        success -> {
                            throw new IllegalStateException("ledger unavailable");
                        });
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenReturn(List.of(ResolvedInput.of(PolicyInputs.of(List.of())), unsettled));
        CompletableFuture<PolicyRun> first = new CompletableFuture<>();
        CompletableFuture<PolicyRun> second = new CompletableFuture<>();
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r1", first), new PolicyRunHandle("r2", second));
        runner.run(policy);
        PolicyRun run = mock(PolicyRun.class);
        when(run.getStatus()).thenReturn(status);

        first.complete(run);
        verifyNoInteractions(eventPublisher);
        second.complete(run);

        verify(eventPublisher)
                .publishEvent(
                        new SourceBatchSettledEvent(
                                policy.id(), policy.inputs().getFirst().sourceId()));
    }

    @Test
    void reportsFailureToTheCompletionHookWhenTheRunDoesNotComplete() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        AtomicBoolean outcome = new AtomicBoolean(true);
        ResolvedInput unit = new ResolvedInput(PolicyInputs.of(List.of()), null, outcome::set);
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any())).thenReturn(List.of(unit));
        CompletableFuture<PolicyRun> completion = new CompletableFuture<>();
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", completion));

        runner.run(policy);
        completion.completeExceptionally(new RuntimeException("boom"));

        assertFalse(outcome.get());
        verifyNoInteractions(eventPublisher);
    }

    @Test
    void skipsSourcesWithNoMatchingBean() {
        InputSpec spec = new InputSpec("s3", Map.of());
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(false);

        runner.run(policy);

        verifyNoInteractions(policyEngine);
    }

    @Test
    void aFullSweepStampsPresenceAndPrunesUnseenRows() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.listsExhaustively()).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenAnswer(
                        invocation -> {
                            ResolveContext ctx = invocation.getArgument(1);
                            ctx.reportPresent(List.of("/in/a.pdf", "/in/b.pdf"));
                            return List.of();
                        });

        runner.run(policy);

        // Presence reporting also bulk-prefetches claim state: one lookup for the whole listing.
        verify(processedLedger).statesFor(eq("p1"), eq(List.of("/in/a.pdf", "/in/b.pdf")));
        verify(processedLedger).markSeen("p1", Set.of("/in/a.pdf", "/in/b.pdf"));
        verify(processedLedger).deleteUnseen(eq("p1"), anyLong());
    }

    @Test
    void aLightSweepClaimsButSkipsLedgerHygiene() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenReturn(List.of(ResolvedInput.of(PolicyInputs.of(List.of()))));
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", new CompletableFuture<>()));

        runner.run(policy, SweepKind.LIGHT);

        verify(policyEngine).runPolicy(eq(policy), any(), any(), any(), any(), any());
        verify(processedLedger, never()).markSeen(any(), any());
        verify(processedLedger, never()).deleteUnseen(any(), anyLong());
    }

    @Test
    void aSourceThatFailsToResolveVetoesCleanupButOthersStillRun() throws Exception {
        InputSpec broken = InputSpec.folder("/broken");
        InputSpec healthy = InputSpec.folder("/healthy");
        Policy policy = policy(List.of(broken, healthy));
        when(folderSource.supports(any())).thenReturn(true);
        when(folderSource.listsExhaustively()).thenReturn(true);
        when(folderSource.resolve(eq(broken), any())).thenThrow(new IOException("mount gone"));
        when(folderSource.resolve(eq(healthy), any()))
                .thenReturn(List.of(ResolvedInput.of(PolicyInputs.of(List.of()))));
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", new CompletableFuture<>()));

        runner.run(policy);

        verify(policyEngine)
                .runPolicy(
                        eq(policy), any(), any(), any(), any(), any()); // healthy source still ran
        verify(processedLedger, never()).deleteUnseen(any(), anyLong()); // history preserved
    }

    @Test
    void aDisabledSourceVetoesCleanup() {
        InputSpec spec = InputSpec.folder("/in");
        String pausedId = sourceStore.save(disabledSourceFrom(spec)).id();
        Policy policy = policyReferencing(List.of(pausedId));

        runner.run(policy);

        verify(processedLedger, never()).deleteUnseen(any(), anyLong());
    }

    @Test
    void aNonExhaustiveSourceVetoesCleanup() throws Exception {
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.listsExhaustively()).thenReturn(false);
        when(folderSource.resolve(eq(spec), any())).thenReturn(List.of());

        runner.run(policy);

        verify(processedLedger, never()).deleteUnseen(any(), anyLong());
    }

    @Test
    void aMissingSourceDoesNotVetoCleanup() {
        // A deleted source's rows age out precisely because cleanup still runs.
        Policy policy = policyReferencing(List.of("ghost-source-id"));

        runner.run(policy);

        verify(processedLedger).deleteUnseen(eq("p1"), anyLong());
    }

    @Test
    void runWithSuppliedInputsBypassesSources() {
        Policy policy = policy(List.of(InputSpec.folder("/in")));
        PolicyInputs inputs = PolicyInputs.of(List.of());
        PolicyRunHandle handle = new PolicyRunHandle("r", new CompletableFuture<>());
        when(policyEngine.runPolicy(policy, inputs, PolicyProgressListener.NOOP, null, null))
                .thenReturn(handle);

        assertSame(handle, runner.runWith(policy, inputs, PolicyProgressListener.NOOP, null));
        verifyNoInteractions(folderSource);
    }

    @Test
    void aFailedDocumentCountDoesNotFailARunThatHasStarted() {
        SourceDocCounter failingCounter = mock(SourceDocCounter.class);
        doThrow(new IllegalStateException("database down"))
                .when(failingCounter)
                .record(any(), anyLong());
        PolicyRunner countingRunner =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        failingCounter,
                        processedLedger,
                        new ApplicationProperties(),
                        reachableOwners(),
                        databaseLicenseGuard,
                        mock(PolicyFailureRecorder.class),
                        eventPublisher);
        Policy policy = policy(List.of(InputSpec.folder("/in")));
        PolicyInputs inputs = PolicyInputs.of(List.of());
        PolicyRunHandle handle = new PolicyRunHandle("r", new CompletableFuture<>());
        when(policyEngine.runPolicy(policy, inputs, PolicyProgressListener.NOOP, null, null))
                .thenReturn(handle);

        assertSame(
                handle, countingRunner.runWith(policy, inputs, PolicyProgressListener.NOOP, null));
    }

    @Test
    void anAttendedRunCarriesTheClientsOwnDocumentReferenceAndNoSource() {
        // A failure of this run can then name the document the user is still holding, and the null
        // sourceId is what marks the reference as the client's own rather than a source's hash.
        Policy policy = policy(List.of());
        PolicyInputs inputs = PolicyInputs.of(List.of(new ByteArrayResource("a".getBytes())));
        when(policyEngine.runPolicy(
                        policy, inputs, PolicyProgressListener.NOOP, null, "editor-file-1"))
                .thenReturn(new PolicyRunHandle("r", new CompletableFuture<>()));

        runner.runWith(policy, inputs, PolicyProgressListener.NOOP, "editor-file-1");

        verify(policyEngine)
                .runPolicy(policy, inputs, PolicyProgressListener.NOOP, null, "editor-file-1");
    }

    @Test
    void anUnattendedRunCarriesItsSourcesIdentityByName() throws Exception {
        // The identity reaches the run as the source produced it - name-shaped, so the run can
        // be displayed by the file it processes and a released claim resolves in the ledger.
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        String sourceId = policy.inputs().getFirst().sourceId();
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any()))
                .thenReturn(
                        List.of(
                                ResolvedInput.forFile(
                                        PolicyInputs.of(List.of()), "/in/doc.pdf", success -> {})));
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", new CompletableFuture<>()));

        runner.run(policy);

        verify(policyEngine)
                .runPolicy(
                        eq(policy),
                        any(),
                        any(),
                        eq(sourceStore.get(sourceId).orElseThrow()),
                        eq("/in/doc.pdf"),
                        any());
    }

    @Test
    void runWithRecordsSuppliedDocsAgainstTheEditorSourceForThePolicyTeam() {
        Policy policy =
                new Policy(
                        "p1",
                        "p",
                        "owner",
                        true,
                        List.of(),
                        List.of(new PipelineStep("/api/v1/misc/compress-pdf", Map.of())),
                        OutputSpec.inline(),
                        7L);
        PolicyInputs inputs =
                PolicyInputs.of(
                        List.of(
                                new ByteArrayResource("a".getBytes()),
                                new ByteArrayResource("b".getBytes())));
        when(policyEngine.runPolicy(
                        policy, inputs, PolicyProgressListener.NOOP, null, "editor-file-1"))
                .thenReturn(new PolicyRunHandle("r", new CompletableFuture<>()));

        runner.runWith(policy, inputs, PolicyProgressListener.NOOP, "editor-file-1");

        String key = EditorSource.counterKey(7L);
        assertEquals(2, docCounter.statsFor(List.of(key)).get(key).total());
    }

    @Test
    void sourcesWithoutReachableOwnersAreNotClaimedOrPruned() {
        ApplicationProperties loginOn = new ApplicationProperties();
        loginOn.getSecurity().setEnableLogin(true);
        PolicyRunner enforced =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        docCounter,
                        processedLedger,
                        loginOn,
                        guardOver(loginOn, noUsers()),
                        org.mockito.Mockito.mock(
                                stirling.software.proprietary.security.configuration.ee
                                        .DatabaseLicenseGuard.class),
                        org.mockito.Mockito.mock(PolicyFailureRecorder.class),
                        eventPublisher);
        for (String owner : new String[] {null, "", "deleted-user"}) {
            Source source =
                    sourceStore.save(
                            new Source(
                                    null,
                                    "Input",
                                    "folder",
                                    Map.of("directory", "/in"),
                                    true,
                                    owner,
                                    null));
            SweepOutcome outcome = enforced.run(policyReferencing(List.of(source.id())));
            assertTrue(outcome.runIds().isEmpty());
        }
        verifyNoInteractions(folderSource, policyEngine, processedLedger);
    }

    @Test
    void anOwnerlessProcessingFolderIsNotSweptUnderLogin() {
        // Created while login was disabled, so stamped with no owner; enabling login strands it
        // where no user can list, pause, revert, or delete it. Sweeping it anyway would keep
        // replacing files in place in a folder nobody can reach.
        assertNotSwept(policy(List.of()).withOwner(null));
    }

    @Test
    void aProcessingFolderWhoseOwnerNoLongerExistsIsNotSwept() {
        // Renaming or deleting the owner strands the folder the same way a null owner does: the
        // stamped name matches no user, so the owner check fails for everyone.
        assertNotSwept(policy(List.of()).withOwner("renamed-away"));
    }

    /** Asserts the engine refuses this processing folder under login, and starts no run. */
    private void assertNotSwept(Policy stranded) {
        ApplicationProperties loginOn = new ApplicationProperties();
        loginOn.getSecurity().setEnableLogin(true);
        PolicyRunner enforced =
                new PolicyRunner(
                        policyEngine,
                        List.of(folderSource),
                        sourceStore,
                        docCounter,
                        processedLedger,
                        loginOn,
                        guardOver(loginOn, noUsers()),
                        org.mockito.Mockito.mock(
                                stirling.software.proprietary.security.configuration.ee
                                        .DatabaseLicenseGuard.class),
                        org.mockito.Mockito.mock(PolicyFailureRecorder.class),
                        eventPublisher);

        SweepOutcome outcome = enforced.run(stranded.withSurface(Policy.SURFACE_PROCESSING_FOLDER));

        assertTrue(outcome.runIds().isEmpty());
        verifyNoInteractions(policyEngine);
    }

    /** A guard with login off, so it reports no orphans and never reads a user. */
    private static PolicyAccessGuard reachableOwners() {
        return guardOver(new ApplicationProperties(), mock(UserServiceInterface.class));
    }

    /** A user service with an empty users table: every stamped owner reads as gone. */
    private static UserServiceInterface noUsers() {
        UserServiceInterface users = mock(UserServiceInterface.class);
        // lenient: a null owner is stranded without the guard ever reaching the lookup.
        lenient().when(users.usernameExists(any())).thenReturn(false);
        return users;
    }

    private static PolicyAccessGuard guardOver(
            ApplicationProperties properties, UserServiceInterface users) {
        return new PolicyAccessGuard(users, properties, mock(PolicyManagementAuthority.class));
    }

    /** Persists each spec as a source and returns a policy referencing them by id. */
    private Policy policy(List<InputSpec> sources) {
        List<String> sourceIds =
                sources.stream().map(spec -> sourceStore.save(sourceFrom(spec)).id()).toList();
        return policyReferencing(sourceIds);
    }

    private static Policy policyReferencing(List<String> sourceIds) {
        return new Policy(
                "p1",
                "p",
                "owner",
                true,
                sourceIds.stream().map(PipelineInput::manual).toList(),
                List.of(new PipelineStep("/api/v1/misc/compress-pdf", Map.of())),
                OutputSpec.inline());
    }

    private static Source sourceFrom(InputSpec spec) {
        return new Source(null, "src", spec.type(), spec.options(), true, "owner", null);
    }

    private static Source disabledSourceFrom(InputSpec spec) {
        return new Source(null, "src", spec.type(), spec.options(), false, "owner", null);
    }

    @Test
    void awaitQuiesceReturnsOnceRunsSettle() {
        when(policyEngine.hasActiveRuns("p1")).thenReturn(true, false);

        assertTrue(runner.awaitQuiesce("p1", java.time.Duration.ofSeconds(2)));
    }

    @Test
    void awaitQuiesceTimesOutOnARunThatNeverSettles() {
        when(policyEngine.hasActiveRuns("p1")).thenReturn(true);

        assertFalse(runner.awaitQuiesce("p1", java.time.Duration.ofMillis(50)));
    }

    @ParameterizedTest
    @EnumSource(
            value = PolicyRunStatus.class,
            names = {"FAILED", "CANCELLED"})
    void unstartedRunsReleaseTheirClaimsWithoutRequestingAnotherBatch(PolicyRunStatus status)
            throws Exception {
        doCallRealMethod().when(processedLedger).settleCancelled(any(), any(), any());
        InputSpec spec = InputSpec.folder("/in");
        Policy policy = policy(List.of(spec));
        java.util.concurrent.atomic.AtomicBoolean outcome =
                new java.util.concurrent.atomic.AtomicBoolean(true);
        ResolvedInput unit =
                new ResolvedInput(PolicyInputs.of(List.of()), "/in/doc.pdf", outcome::set);
        when(folderSource.supports(spec)).thenReturn(true);
        when(folderSource.resolve(eq(spec), any())).thenReturn(List.of(unit));
        CompletableFuture<PolicyRun> completion = new CompletableFuture<>();
        when(policyEngine.runPolicy(any(), any(), any(), any(), any(), any()))
                .thenReturn(new PolicyRunHandle("r", completion));
        runner.run(policy);

        PolicyRun run = mock(PolicyRun.class);
        when(run.getStatus()).thenReturn(status);
        if (status == PolicyRunStatus.FAILED) {
            when(run.getErrorCode()).thenReturn(PolicyEngine.QUEUE_FULL_CODE);
        }
        completion.complete(run);

        assertFalse(outcome.get());
        verify(processedLedger).forgetFailure("p1", "/in/doc.pdf");
        verifyNoInteractions(eventPublisher);
    }
}
