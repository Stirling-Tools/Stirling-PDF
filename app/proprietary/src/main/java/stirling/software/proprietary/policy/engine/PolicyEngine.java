package stirling.software.proprietary.policy.engine;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Semaphore;

import org.slf4j.MDC;
import org.springframework.core.io.Resource;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientResponseException;

import jakarta.annotation.PreDestroy;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.job.ResultFile;
import stirling.software.common.service.AutomationRunContext;
import stirling.software.common.service.FileStorage;
import stirling.software.common.service.InternalApiClient;
import stirling.software.common.service.InternalApiTimeoutException;
import stirling.software.common.service.JobOwnershipService;
import stirling.software.common.service.JobQueue;
import stirling.software.common.service.ResourceMonitor;
import stirling.software.common.service.TaskManager;
import stirling.software.common.util.ExecutorFactory;
import stirling.software.common.util.JobContext;
import stirling.software.proprietary.connectedaccount.ConnectedAccountAccess;
import stirling.software.proprietary.document.DocumentFacts;
import stirling.software.proprietary.document.conditions.ConditionEvaluator;
import stirling.software.proprietary.failure.DownstreamProblemDetail;
import stirling.software.proprietary.failure.FailureKind;
import stirling.software.proprietary.failure.PolicyFailureRecorder;
import stirling.software.proprietary.policy.asset.PolicyAssetResolver;
import stirling.software.proprietary.policy.microsoft.MicrosoftDrive;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.PipelineDefinition;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.model.PolicyRun;
import stirling.software.proprietary.policy.model.PolicyRunView;
import stirling.software.proprietary.policy.model.RoutedDestination;
import stirling.software.proprietary.policy.model.WaitState;
import stirling.software.proprietary.policy.output.OutputDelivery;
import stirling.software.proprietary.policy.output.PolicyOutputResolver;
import stirling.software.proprietary.policy.output.PolicyOutputSink;
import stirling.software.proprietary.policy.progress.PolicyProgressListener;
import stirling.software.proprietary.policy.source.Source;
import stirling.software.proprietary.service.DownstreamEntitlementError;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Runs pipelines asynchronously as tracked jobs. {@link #submit} returns a run id immediately; the
 * pipeline runs on a virtual thread (so a step blocked on a slow tool does not hold a platform
 * thread). Drives {@link PolicyExecutor} for the step loop, projects status/outputs into {@link
 * TaskManager} (existing job endpoints work unchanged), and keeps live state in {@link
 * PolicyRunRegistry}.
 *
 * <p>Manages its own virtual-thread execution rather than {@code JobExecutorService}, which
 * force-completes a job once its work returns: incompatible with a run that suspends in {@code
 * WAITING_FOR_INPUT}. Still applies the shared {@link ResourceMonitor}/{@link JobQueue} admission
 * control so heavy runs queue under load.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PolicyEngine {

    // Admission weight for one run. Weighted heavy: a run chains many tools and holds intermediate
    // files. See ResourceMonitor#shouldQueueJob(int).
    private static final int RUN_RESOURCE_WEIGHT = 50;

    // errorCode marking a run that was never admitted (job queue full under load). Transient: the
    // client treats it as "busy" and retries, rather than as a terminal processing failure.
    static final String QUEUE_FULL_CODE = "POLICY_QUEUE_FULL";

    private final PolicyExecutor stepExecutor;
    private final TaskManager taskManager;
    private final PolicyRunRegistry registry;
    // Durable record of why a run failed. Best-effort by contract: see PolicyFailureRecorder.
    private final PolicyFailureRecorder failureRecorder;
    private final FileStorage fileStorage;
    private final JobOwnershipService jobOwnershipService;
    private final List<PolicyOutputSink> outputSinks;
    private final PolicyOutputResolver outputResolver;
    private final ResourceMonitor resourceMonitor;
    private final JobQueue jobQueue;
    private final PolicyAssetResolver assetResolver;

    /** Empty unless Purview protection is on; runs then skip every protection check. */
    private final Optional<ProtectedPdfRuns> protectedPdfRuns;

    private final ExecutorService asyncExecutor = ExecutorFactory.newVirtualThreadExecutor();

    // Builds the per-document facts routing rules match against. Stateless, so a shared instance.
    private static final ObjectMapper FACTS_MAPPER = JsonMapper.builder().build();

    /** Stop the service-owned executor when the application context is closed or restarted. */
    @PreDestroy
    void shutdown() {
        log.debug("Shutting down policy engine executor");
        asyncExecutor.shutdown();
        try {
            if (!asyncExecutor.awaitTermination(5, java.util.concurrent.TimeUnit.SECONDS)) {
                asyncExecutor.shutdownNow();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            asyncExecutor.shutdownNow();
        }
    }

    /**
     * Submit a pipeline to run asynchronously. The handle's run id scopes a {@link TaskManager} job
     * (status/notes/results observable via the job endpoints); its future resolves when the run
     * reaches a terminal or paused state.
     */
    public PolicyRunHandle submit(
            PipelineDefinition definition, PolicyInputs inputs, PolicyProgressListener listener) {
        return submit(definition, inputs, listener, null);
    }

    /**
     * As {@link #submit(PipelineDefinition, PolicyInputs, PolicyProgressListener)}, recording the
     * originating stored policy's id on the run ({@code null} for ad-hoc pipelines). The id lets a
     * client attribute a run it rediscovers via {@code GET /policies/runs} after losing local state
     * (e.g. a refresh before it recorded the run), so a finished run is never orphaned server-side.
     */
    public PolicyRunHandle submit(
            PipelineDefinition definition,
            PolicyInputs inputs,
            PolicyProgressListener listener,
            String policyId) {
        // Ad-hoc run (no stored policy): bill whoever kicked it off and own its outputs as them.
        // Captured on this request thread, which the async worker does not inherit.
        String principal = currentActingPrincipal();
        return submitForPrincipal(
                principal,
                principal,
                principal,
                policyId,
                definition,
                inputs,
                new ProtectedPdfRuns.RunAccount(null, principal),
                listener,
                null,
                null,
                null);
    }

    /** Run a stored policy on demand. {@code enabled} gates triggers, not explicit runs. */
    public PolicyRunHandle runPolicy(
            Policy policy, PolicyInputs inputs, PolicyProgressListener listener) {
        return runPolicy(policy, inputs, listener, null, null);
    }

    /**
     * As {@link #runPolicy(Policy, PolicyInputs, PolicyProgressListener)}, recording which source
     * fed the run and its opaque reference to the document. The first says where an unattended
     * failure came from; the second identifies repeat failures of the same document. Source-fed
     * outputs belong to the source owner even when a different user triggers the run. Uploaded
     * documents belong to the caller; a generator with no input belongs to the pipeline creator.
     */
    public PolicyRunHandle runPolicy(
            Policy policy,
            PolicyInputs inputs,
            PolicyProgressListener listener,
            Source source,
            String fileIdentity) {
        return runPolicy(policy, inputs, listener, source, fileIdentity, null);
    }

    /**
     * As above, pacing execution through {@code admission}: runs register immediately (pending) but
     * execute only while holding a permit. Null means ungated.
     */
    public PolicyRunHandle runPolicy(
            Policy policy,
            PolicyInputs inputs,
            PolicyProgressListener listener,
            Source source,
            String fileIdentity,
            Semaphore admission) {
        String triggeringUser = currentActingPrincipal();
        String sourceId = source == null ? null : source.id();
        String fileOwner = source == null ? triggeringUser : source.owner();
        if (source == null && inputs.primary().isEmpty()) {
            fileOwner = policy.owner() != null ? policy.owner() : triggeringUser;
        }
        // The pipeline's payer is independent of the document owner and the incident's actor.
        String billingPrincipal = policy.owner() != null ? policy.owner() : triggeringUser;
        PolicyInputs resolved;
        PipelineDefinition definition;
        try {
            // Supporting files and destinations resolve before the worker loses the request
            // principal.
            resolved = assetResolver.resolve(policy, inputs);
            definition =
                    new PipelineDefinition(
                            policy.name(),
                            policy.steps(),
                            outputResolver.resolve(policy),
                            outputResolver.resolveRouting(policy));
        } catch (RuntimeException e) {
            if (sourceId == null) {
                throw e;
            }
            // Sources already claimed their inputs; a terminal handle settles every claim normally.
            PolicyRun run =
                    registerRun(
                            policy.id(),
                            new PipelineDefinition(policy.name(), policy.steps(), List.of()),
                            sourceId,
                            fileIdentity,
                            triggeringUser,
                            fileOwner,
                            billingPrincipal);
            String message = "Policy run could not start: " + e.getMessage();
            run.fail(message);
            taskManager.setError(run.getRunId(), message);
            recordFailure(run, message, e);
            return new PolicyRunHandle(run.getRunId(), CompletableFuture.completedFuture(run));
        }
        return submitForPrincipal(
                billingPrincipal,
                fileOwner,
                triggeringUser,
                policy.id(),
                definition,
                resolved,
                new ProtectedPdfRuns.RunAccount(microsoftAccountOf(source), fileOwner),
                listener,
                sourceId,
                fileIdentity,
                admission);
    }

    private PolicyRunHandle submitForPrincipal(
            String billingPrincipal,
            String fileOwner,
            String triggeringUser,
            String policyId,
            PipelineDefinition definition,
            PolicyInputs inputs,
            ProtectedPdfRuns.RunAccount runAccount,
            PolicyProgressListener listener,
            String sourceId,
            String fileIdentity,
            Semaphore admission) {
        PolicyRun run =
                registerRun(
                        policyId,
                        definition,
                        sourceId,
                        fileIdentity,
                        triggeringUser,
                        fileOwner,
                        billingPrincipal);
        String runId = run.getRunId();
        CompletableFuture<PolicyRun> completion = new CompletableFuture<>();
        PolicyProgressListener tracking = trackingListener(runId, run, listener);
        // Re-establish the acting principal as the audit principal on the worker thread. Each tool
        // step dispatches via InternalApiClient, which resolves the caller from
        // UserService.getCurrentUsername() — that has an MDC `auditPrincipal` fallback for async
        // threads. Without this the worker has no identity, tool calls fall back to the
        // INTERNAL_API_USER, and PAYG charges that system account instead of the owner's team.
        Runnable task =
                () ->
                        runAsPrincipal(
                                billingPrincipal,
                                fileOwner,
                                definition.name(),
                                () -> {
                                    // Pacing gate: park (cheap on a virtual thread, and the run
                                    // honestly reads as pending) until a slot frees up.
                                    if (admission != null) {
                                        try {
                                            admission.acquire();
                                        } catch (InterruptedException e) {
                                            // Shutdown while parked: never ran, never will.
                                            Thread.currentThread().interrupt();
                                            completion.completeExceptionally(e);
                                            return;
                                        }
                                    }
                                    try {
                                        runToCompletion(
                                                run, inputs, runAccount, tracking, completion);
                                    } finally {
                                        if (admission != null) {
                                            admission.release();
                                        }
                                    }
                                });

        // One admission unit per run; steps run synchronously within it, so this gates heavy work
        // without the pool-within-pool risk of queueing each tool call.
        if (resourceMonitor.shouldQueueJob(RUN_RESOURCE_WEIGHT)) {
            log.debug("Queueing policy run {} under resource pressure", runId);
            jobQueue.queueJob(
                            runId,
                            RUN_RESOURCE_WEIGHT,
                            () -> {
                                task.run();
                                return null;
                            },
                            0L)
                    .exceptionally(ex -> failRejectedRun(run, completion, ex));
        } else {
            asyncExecutor.execute(task);
        }
        return new PolicyRunHandle(runId, completion);
    }

    private PolicyRun registerRun(
            String policyId,
            PipelineDefinition definition,
            String sourceId,
            String fileIdentity,
            String triggeringUser,
            String fileOwner,
            String pipelineOwner) {
        String runId =
                jobOwnershipService.createScopedJobKey(UUID.randomUUID().toString(), fileOwner);
        taskManager.createTask(runId);
        // Tag the shared job entry with the policy id so peers can list it as a policy run.
        if (policyId != null) {
            taskManager.putMetadata(runId, "policyId", policyId);
        }
        PolicyRun run =
                new PolicyRun(
                        runId,
                        policyId,
                        definition,
                        sourceId,
                        fileIdentity,
                        triggeringUser,
                        fileOwner,
                        pipelineOwner);
        taskManager.putMetadata(runId, "externalOutput", String.valueOf(run.externalOutput()));
        registry.register(run);
        return run;
    }

    public PolicyRun getRun(String runId) {
        return registry.get(runId);
    }

    /**
     * Mark a run cancelled if not already finished. Does not yet interrupt an in-flight tool call.
     */
    public boolean cancel(String runId) {
        PolicyRun run = registry.get(runId);
        if (run == null) {
            return false;
        }
        boolean cancelled = run.cancel();
        if (cancelled) {
            taskManager.addNote(runId, "Run cancelled by request");
        }
        return cancelled;
    }

    /**
     * Cancel every non-terminal run of one policy; returns how many transitioned. Pending runs die
     * before starting; one inside a tool call finishes that call, then settles as cancelled.
     */
    public int cancelAllFor(String policyId) {
        int cancelled = 0;
        for (PolicyRun run : registry.all()) {
            if (policyId.equals(run.getPolicyId()) && run.cancel()) {
                taskManager.addNote(run.getRunId(), "Run cancelled by revert");
                cancelled++;
            }
        }
        return cancelled;
    }

    /** Whether any run of this policy has not yet reached a terminal state. */
    public boolean hasActiveRuns(String policyId) {
        return registry.all().stream()
                .anyMatch(
                        run -> policyId.equals(run.getPolicyId()) && !run.getStatus().isTerminal());
    }

    /** Resume a run paused in {@code WAITING_FOR_INPUT}. Not yet implemented. */
    public String resume(String runId, List<Resource> additionalInputs) {
        throw new UnsupportedOperationException("Pause/resume is not yet implemented");
    }

    private void runToCompletion(
            PolicyRun run,
            PolicyInputs inputs,
            ProtectedPdfRuns.RunAccount runAccount,
            PolicyProgressListener listener,
            CompletableFuture<PolicyRun> completion) {
        String runId = run.getRunId();
        // One policy run = one automation run. Scope the run id on this worker thread (the async
        // hop already happened) so every tool sub-step dispatched via InternalApiClient groups into
        // a single charge, and two separate policy runs on the same document stay distinct charges.
        try (AutomationRunContext.Scope runScope = AutomationRunContext.open(runId)) {
            PolicyExecutionResult result = null;
            try {
                if (!run.markRunning()) {
                    // Cancelled before it started: nothing runs, nothing delivers.
                    return;
                }
                try (ProtectedPdfRuns.Unlocked unlocked =
                        protectedPdfRuns.isEmpty()
                                ? null
                                : protectedPdfRuns
                                        .get()
                                        .unlock(inputs, runAccount, run.getDefinition().steps())) {
                    result =
                            unlocked == null
                                    ? stepExecutor.execute(run.getDefinition(), inputs, listener)
                                    : executeUnlocked(run.getDefinition(), unlocked, listener);
                    if (!run.beginDelivery()) {
                        // Cancelled while the steps ran: discard the produced files —
                        // delivering would stamp results over files being restored right now.
                        taskManager.addNote(runId, "Cancelled before delivery; results discarded");
                        return;
                    }
                    // Route on the readable results: a protected file hides its facts.
                    List<Resource> delivered =
                            unlocked == null ? result.files() : unlocked.protect(result);
                    List<ResultFile> outputs =
                            deliver(run, runId, inputs, delivered, result.files());
                    taskManager.setMultipleFileResults(runId, outputs);
                    taskManager.setComplete(runId);
                    run.complete(outputs);
                }
            } catch (PolicyInputRequiredException e) {
                // Expected path: suspend rather than fail. Persist intermediates as fileIds so the
                // run
                // can resume after this worker thread is gone.
                WaitState wait = suspend(e);
                run.waitForInput(wait);
                taskManager.addNote(runId, "Waiting for input: " + e.getMessage());
            } catch (InternalApiTimeoutException e) {
                String message = toolTimeoutMessage(e);
                log.error(
                        "Policy run {} timed out on {}: {}",
                        runId,
                        e.getEndpointPath(),
                        e.getMessage());
                run.fail(message);
                taskManager.setError(runId, message);
                recordFailure(run, message, e);
            } catch (RestClientResponseException e) {
                // A downstream tool call returned an error status. When it's a structured
                // entitlement
                // response (401/402 with a JSON `error` sentinel), surface that code onto the run
                // so
                // the
                // client can react — e.g. pop the usage-limit modal — instead of only seeing a
                // generic
                // failure. We don't interpret the code here (that would couple this module to the
                // saas
                // billing layer); we just pass it through for the client to map. Other statuses
                // fall
                // through to the generic failure below.
                String code = DownstreamEntitlementError.extractCode(e);
                if (code != null) {
                    log.info(
                            "Policy run {} blocked by downstream entitlement gate ({})",
                            runId,
                            code);
                    String message = "Usage limit reached";
                    failWithCode(
                            run, message, code, DownstreamEntitlementError.extractSubscribed(e));
                    recordFailure(run, message, e);
                } else {
                    String message = "Policy run failed: " + downstreamMessage(e);
                    log.error("Policy run {} failed (downstream HTTP error)", runId, e);
                    // Carry the tool's own error code onto the run, so a client sees the same
                    // code the review surface classifies the failure on.
                    failWithCode(run, message, DownstreamProblemDetail.errorCodeOf(e), null);
                    recordFailure(run, message, e);
                }
            } catch (Exception e) {
                String message = "Policy run failed: " + e.getMessage();
                log.error("Policy run {} failed", runId, e);
                run.fail(message);
                taskManager.setError(runId, message);
                recordFailure(run, message, e);
            } finally {
                // Delivery stored its own copies, so the step outputs are not needed any longer.
                if (result != null) {
                    result.close();
                }
                // Always resolve so stream/await callers unblock.
                completion.complete(run);
            }
        }
    }

    /** Stores the code with the job too, so a client polling another node can act on it. */
    private void failWithCode(PolicyRun run, String message, String code, Boolean subscribed) {
        run.failWithCode(message, code, subscribed);
        if (code != null) {
            taskManager.putMetadata(run.getRunId(), PolicyRunView.ERROR_CODE, code);
        }
        if (subscribed != null) {
            taskManager.putMetadata(
                    run.getRunId(), PolicyRunView.ERROR_SUBSCRIBED, subscribed.toString());
        }
        taskManager.setError(run.getRunId(), message);
    }

    private PolicyExecutionResult executeUnlocked(
            PipelineDefinition definition,
            ProtectedPdfRuns.Unlocked unlocked,
            PolicyProgressListener listener)
            throws IOException {
        try {
            return stepExecutor.execute(definition, unlocked.inputs(), listener);
        } catch (PolicyInputRequiredException e) {
            if (!unlocked.hasProtectedInputs()) {
                throw e;
            }
            throw new IOException(
                    "Runs on Microsoft Purview-protected PDFs cannot pause for input: "
                            + e.getMessage(),
                    e);
        }
    }

    private static Long microsoftAccountOf(Source source) {
        if (source == null || MicrosoftDrive.fromOption(source.type()) == null) {
            return null;
        }
        return ConnectedAccountAccess.accountIdOf(source.options());
    }

    private ResponseEntity<?> failRejectedRun(
            PolicyRun run, CompletableFuture<PolicyRun> completion, Throwable ex) {
        // Only reached if the run never started (e.g. queue full); a started run resolves its own
        // completion in runToCompletion.
        if (!completion.isDone()) {
            String message = "Policy run could not be queued: " + ex.getMessage();
            log.error("Policy run {} was not admitted: {}", run.getRunId(), ex.getMessage());
            // Transient admission rejection, not a processing failure (see QUEUE_FULL_CODE).
            failWithCode(run, message, QUEUE_FULL_CODE, null);
            // No exception to classify here: nothing was thrown by a tool, the run simply was not
            // admitted. Record it explicitly so a run lost to load pressure is still accounted for.
            // Attributed like any other failure: a user whose run was refused is still the person
            // holding that document, and an unattended sweep's run carries no triggering user.
            failureRecorder.recordRunFailureAs(
                    FailureKind.UNKNOWN,
                    run.getRunId(),
                    run.getPolicyId(),
                    run.getSourceId(),
                    run.failureActor(),
                    message);
            completion.complete(run);
        }
        return null;
    }

    /**
     * What a downstream tool said, preferring its Problem Details {@code detail} over the raw
     * exception text, which buries that sentence inside the serialised body.
     */
    private static String downstreamMessage(RestClientResponseException e) {
        String detail = DownstreamProblemDetail.detailOf(e);
        return detail != null ? detail : e.getMessage();
    }

    /**
     * Record why a run failed. Called after the run's own state transition and task-manager update,
     * so a recording problem cannot change the outcome the caller observes.
     *
     * <p>The actor is the run's own, not the MDC audit principal, which carries the billing
     * identity: for a stored policy always its owner. Unattended, it falls back to the document's.
     */
    private void recordFailure(PolicyRun run, String message, Throwable cause) {
        failureRecorder.recordRunFailure(
                run.getRunId(),
                run.getPolicyId(),
                run.getSourceId(),
                run.getFileIdentity(),
                run.failureActor(),
                message,
                cause);
    }

    private WaitState suspend(PolicyInputRequiredException e) {
        List<String> fileIds = new ArrayList<>();
        for (Resource resource : e.getPendingFiles()) {
            String name = resource.getFilename() != null ? resource.getFilename() : "pending";
            try (InputStream is = resource.getInputStream()) {
                fileIds.add(fileStorage.storeInputStream(is, name).fileId());
            } catch (IOException io) {
                log.warn("Failed to persist pending file for paused run: {}", io.getMessage());
            }
        }
        return new WaitState(e.getMessage(), e.getResumeStepIndex(), fileIds);
    }

    private PolicyProgressListener trackingListener(
            String runId, PolicyRun run, PolicyProgressListener delegate) {
        return new PolicyProgressListener() {
            @Override
            public void onStepStart(int stepIndex, int stepCount, String operation) {
                run.enterStep(stepIndex);
                taskManager.addNote(
                        runId,
                        "Step " + stepIndex + "/" + stepCount + ": " + operation + " started");
                delegate.onStepStart(stepIndex, stepCount, operation);
            }

            @Override
            public void onStepComplete(int stepIndex, int stepCount, String operation) {
                taskManager.addNote(
                        runId,
                        "Step " + stepIndex + "/" + stepCount + ": " + operation + " completed");
                delegate.onStepComplete(stepIndex, stepCount, operation);
            }

            @Override
            public void onHeartbeat() {
                delegate.onHeartbeat();
            }
        };
    }

    /**
     * Deliver a finished run's files. Without routing rules every file goes to every destination.
     * With them, each file is matched against the rules in order and delivered to the first
     * destination that claims it (a file no rule claims falls back to the run's outputs). Files are
     * grouped by destination so a sink - which sets up a connection per call - is called once each.
     */
    private List<ResultFile> deliver(
            PolicyRun run,
            String runId,
            PolicyInputs inputs,
            List<Resource> files,
            List<Resource> routingSources)
            throws IOException {
        OutputDelivery delivery =
                new OutputDelivery(
                        runId,
                        run.getPolicyId(),
                        inputs,
                        JobContext.getOwner(),
                        null,
                        run.getPipelineOwner());
        List<OutputSpec> fallback = run.getDefinition().outputs();
        if (fallback.isEmpty()) {
            // No destinations means inline delivery (results returned to the caller), preserving
            // ad-hoc/AI behaviour.
            fallback = List.of(OutputSpec.inline());
        }
        List<RoutedDestination> routing = run.getDefinition().routing();
        if (routing.isEmpty()) {
            return deliverGrouped(delivery, groupedToAll(files, fallback));
        }
        Map<OutputSpec, List<Resource>> byDestination = new LinkedHashMap<>();
        for (int i = 0; i < files.size(); i++) {
            Resource file = files.get(i);
            Resource source = i < routingSources.size() ? routingSources.get(i) : file;
            JsonNode facts = DocumentFacts.of(file, FACTS_MAPPER);
            if (source != file) {
                facts = withReadableFacts(facts, DocumentFacts.of(source, FACTS_MAPPER));
            }
            for (OutputSpec target : destinationsFor(routing, fallback, facts)) {
                byDestination.computeIfAbsent(target, key -> new ArrayList<>()).add(file);
            }
        }
        return deliverGrouped(delivery, byDestination);
    }

    /**
     * A protected file hides its content facts. Take them from the readable result, keeping the
     * delivered file's identity, encryption and sensitivity label.
     */
    static JsonNode withReadableFacts(JsonNode delivered, JsonNode readable) {
        if (!(readable instanceof ObjectNode merged) || !(delivered instanceof ObjectNode)) {
            return delivered;
        }
        merged = merged.deepCopy();
        JsonNode label = delivered.get("sensitivityLabel");
        if (label != null) {
            merged.set("sensitivityLabel", label);
        }
        if (delivered.get("document") instanceof ObjectNode deliveredDoc
                && merged.get("document") instanceof ObjectNode readableDoc) {
            for (String key : List.of("filename", "extension", "sizeBytes", "encrypted")) {
                if (deliveredDoc.has(key)) {
                    readableDoc.set(key, deliveredDoc.get(key));
                }
            }
        }
        return merged;
    }

    private static List<OutputSpec> destinationsFor(
            List<RoutedDestination> routing, List<OutputSpec> fallback, JsonNode facts) {
        for (RoutedDestination routed : routing) {
            if (ConditionEvaluator.matches(routed.rule().condition(), facts)) {
                return List.of(routed.destination());
            }
        }
        return fallback;
    }

    private static Map<OutputSpec, List<Resource>> groupedToAll(
            List<Resource> files, List<OutputSpec> destinations) {
        Map<OutputSpec, List<Resource>> byDestination = new LinkedHashMap<>();
        for (OutputSpec destination : destinations) {
            byDestination.put(destination, files);
        }
        return byDestination;
    }

    private List<ResultFile> deliverGrouped(
            OutputDelivery delivery, Map<OutputSpec, List<Resource>> byDestination)
            throws IOException {
        List<ResultFile> outputs = new ArrayList<>();
        for (Map.Entry<OutputSpec, List<Resource>> entry : byDestination.entrySet()) {
            outputs.addAll(
                    sinkFor(entry.getKey()).deliver(delivery, entry.getValue(), entry.getKey()));
        }
        return outputs;
    }

    private PolicyOutputSink sinkFor(OutputSpec spec) {
        return outputSinks.stream()
                .filter(sink -> sink.supports(spec))
                .findFirst()
                .orElseThrow(
                        () ->
                                new IllegalStateException(
                                        "No output sink supports spec: "
                                                + (spec == null ? "<null>" : spec.type())));
    }

    private static String toolTimeoutMessage(InternalApiTimeoutException e) {
        return String.format(
                "The %s tool did not respond within %d seconds and was aborted.",
                e.getEndpointPath(), e.getReadTimeout().toSeconds());
    }

    /**
     * MDC key {@code UserService.getCurrentUsername()} reads as its async fallback (stamped by the
     * controller audit aspect on request threads). We reuse it to carry the billing identity onto
     * the policy worker thread.
     */
    public static final String AUDIT_PRINCIPAL_MDC_KEY = "auditPrincipal";

    /**
     * The username to bill an ad-hoc run to, captured on the submitting (request) thread. Prefers
     * the audit principal the controller aspect already stamped; falls back to the security context
     * name. {@code anonymousUser} (and no identity) resolve to null so we don't try to bill it.
     */
    private static String currentActingPrincipal() {
        String mdc = MDC.get(AUDIT_PRINCIPAL_MDC_KEY);
        if (mdc != null && !mdc.isBlank()) {
            return mdc;
        }
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null) {
            return null;
        }
        String name = auth.getName();
        return "anonymousUser".equals(name) ? null : name;
    }

    /**
     * Run {@code body} with {@code principal} set as the audit principal in MDC, so async tool
     * dispatch attributes (and charges) usage to that user. A null/blank principal runs as-is.
     * Restores the previous MDC value afterward (defensive — worker threads aren't pooled).
     */
    private static void runAsPrincipal(
            String billingPrincipal, String fileOwner, String policyName, Runnable body) {
        // Tool dispatch reads the billing principal; output storage reads the document owner.
        String previousPrincipal = MDC.get(AUDIT_PRINCIPAL_MDC_KEY);
        String previousPolicyName = MDC.get(InternalApiClient.POLICY_NAME_MDC_KEY);
        String previousOwner = JobContext.getOwner();
        if (billingPrincipal != null && !billingPrincipal.isBlank()) {
            MDC.put(AUDIT_PRINCIPAL_MDC_KEY, billingPrincipal);
        }
        if (policyName != null && !policyName.isBlank()) {
            MDC.put(InternalApiClient.POLICY_NAME_MDC_KEY, policyName);
        }
        if (fileOwner != null && !fileOwner.isBlank()) {
            JobContext.setOwner(fileOwner);
        }
        try {
            body.run();
        } finally {
            if (previousPrincipal != null) {
                MDC.put(AUDIT_PRINCIPAL_MDC_KEY, previousPrincipal);
            } else {
                MDC.remove(AUDIT_PRINCIPAL_MDC_KEY);
            }
            if (previousPolicyName != null) {
                MDC.put(InternalApiClient.POLICY_NAME_MDC_KEY, previousPolicyName);
            } else {
                MDC.remove(InternalApiClient.POLICY_NAME_MDC_KEY);
            }
            JobContext.setOwner(previousOwner);
        }
    }
}
