package stirling.software.proprietary.policy.controller;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;
import java.util.stream.Stream;

import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import io.github.pixee.security.Filenames;
import io.swagger.v3.oas.annotations.Hidden;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.JobStore;
import stirling.software.common.cluster.JobStoreEntry;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.job.JobResponse;
import stirling.software.common.model.tool.ToolDiagnostic;
import stirling.software.common.service.InternalApiClient;
import stirling.software.common.service.JobOwnershipService;
import stirling.software.common.service.ToolChainValidator;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.proprietary.audit.AuditContext;
import stirling.software.proprietary.policy.asset.PolicyAssetCleaner;
import stirling.software.proprietary.policy.asset.PolicyAssetResolver;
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
import stirling.software.proprietary.policy.model.PipelineStep;
import stirling.software.proprietary.policy.model.PipelineValidation;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.model.PolicyPermissions;
import stirling.software.proprietary.policy.model.PolicyRun;
import stirling.software.proprietary.policy.model.PolicyRunStatus;
import stirling.software.proprietary.policy.model.PolicyRunView;
import stirling.software.proprietary.policy.model.RoutingRule;
import stirling.software.proprietary.policy.overview.PoliciesOverviewResponse;
import stirling.software.proprietary.policy.overview.PolicyOverviewService;
import stirling.software.proprietary.policy.progress.PolicyProgressListener;
import stirling.software.proprietary.policy.routing.ClassificationStepPlanner;
import stirling.software.proprietary.policy.source.EditorSource;
import stirling.software.proprietary.policy.source.Source;
import stirling.software.proprietary.policy.source.SourceAccessGuard;
import stirling.software.proprietary.policy.source.SourceDocCounter;
import stirling.software.proprietary.policy.source.SourceStore;
import stirling.software.proprietary.policy.store.PolicyStore;
import stirling.software.proprietary.policy.trigger.PolicyTrigger;
import stirling.software.proprietary.policy.trigger.PolicyTriggerManager;
import stirling.software.proprietary.policy.trigger.TriggerInfo;
import stirling.software.proprietary.util.SecretMasker;

/**
 * Policy CRUD plus pipeline runs (stored or ad-hoc). Runs are async: returns a run id, poll {@code
 * GET /run/{runId}} for status, download outputs via {@code GET /api/v1/general/files/{fileId}}.
 */
@Slf4j
@RestController
@RequestMapping("/api/v1/policies")
@Hidden
@RequiredArgsConstructor
@Tag(name = "Policies", description = "Run tool pipelines on the backend")
public class PolicyController {

    private final PolicyRunner policyRunner;
    private final PolicyRunRegistry runRegistry;
    private final PolicyStore policyStore;
    private final SourceStore sourceStore;
    private final SourceAccessGuard sourceAccessGuard;
    private final SourceDocCounter docCounter;
    private final PolicyValidator policyValidator;
    private final PolicyAccessGuard policyAccessGuard;
    private final PolicyManagementAuthority policyManagementAuthority;
    private final PolicyTriggerManager policyTriggerManager;
    private final PolicyOverviewService policyOverviewService;
    private final PolicyAssetCleaner assetCleaner;
    private final PolicyAssetResolver assetResolver;
    private final ProcessedLedger processedLedger;
    private final List<PolicyTrigger> policyTriggers;
    private final ApplicationProperties applicationProperties;
    private final TempFileManager tempFileManager;
    private final JobOwnershipService jobOwnershipService;
    // Shared job store: lets the run endpoints see runs that executed on other nodes.
    private final JobStore jobStore;
    private final StepSecrets stepSecrets;

    @PostMapping(value = "/run", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Run a tool pipeline",
            description =
                    "Accepts the documents to process (multipart field 'fileInput'), any supporting"
                            + " files (under 'assets[i].key' / 'assets[i].file'), and the pipeline"
                            + " definition as an application/json part named 'json'. Runs the steps"
                            + " in order asynchronously and returns a run id. Poll the run status"
                            + " endpoint and download outputs via /api/v1/general/files/{id}.")
    public ResponseEntity<JobResponse<Void>> run(
            @RequestPart("json") AdHocRunRequest request,
            @RequestParam(value = "policyId", required = false) String policyId,
            @Valid @ModelAttribute PolicyRunFiles files)
            throws IOException {
        PipelineDefinition definition = withStoredStepSecrets(policyId, request.toDefinition());
        stampPolicyAudit(definition);
        requireRunnable(definition);
        validateAdHocRun(definition);
        PolicyInputs uploads = toInputs(files);
        PolicyRunHandle handle =
                startOnUploads(
                        uploads,
                        () ->
                                policyRunner.runAdHoc(
                                        definition,
                                        resolveStoredAssets(policyId, uploads),
                                        PolicyProgressListener.NOOP));
        recordEditorDocs(uploads);
        return ResponseEntity.accepted().body(new JobResponse<>(true, handle.runId(), null));
    }

    @PostMapping(value = "/run/stream", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Run a tool pipeline with live progress",
            description =
                    "Same as /run, but returns Server-Sent Events: a 'step' event as each step"
                            + " starts and completes, then a terminal 'completed', 'failed',"
                            + " 'cancelled', or 'waiting' event carrying the final run view.")
    public SseEmitter runStream(
            @RequestPart("json") AdHocRunRequest request,
            @RequestParam(value = "policyId", required = false) String policyId,
            @Valid @ModelAttribute PolicyRunFiles files)
            throws IOException {
        PipelineDefinition definition = withStoredStepSecrets(policyId, request.toDefinition());
        stampPolicyAudit(definition);
        requireRunnable(definition);
        validateAdHocRun(definition);

        SseEmitter emitter =
                new SseEmitter(applicationProperties.getPolicies().getStreamTimeoutMs());
        emitter.onError(e -> log.warn("Policy run SSE emitter error", e));

        PolicyInputs uploads = toInputs(files);
        PolicyRunHandle handle =
                startOnUploads(
                        uploads,
                        () ->
                                policyRunner.runAdHoc(
                                        definition,
                                        resolveStoredAssets(policyId, uploads),
                                        streamListener(emitter)));
        recordEditorDocs(uploads);
        // whenComplete runs on the worker thread after the run finishes, so the terminal event
        // never races the step events.
        handle.completion()
                .whenComplete(
                        (run, throwable) -> {
                            if (throwable != null) {
                                sendEvent(
                                        emitter,
                                        "failed",
                                        Map.of("message", throwable.getMessage()));
                            } else {
                                sendEvent(emitter, terminalEventName(run), PolicyRunView.of(run));
                            }
                            emitter.complete();
                        });
        return emitter;
    }

    @GetMapping("/run/{runId}")
    @Operation(
            summary = "Get pipeline run status",
            description = "Returns the current status, step cursor, and output files of a run.")
    public ResponseEntity<PolicyRunView> status(@PathVariable String runId) {
        if (!ownedByCurrentUser(runId)) {
            return ResponseEntity.notFound().build();
        }
        PolicyRun run = runRegistry.get(runId);
        if (run != null) {
            return ResponseEntity.ok(PolicyRunView.of(run));
        }
        // Not local: read the run's shared projection so any node can serve its status.
        Optional<JobStoreEntry> entry = jobStore.get(runId);
        if (entry.isPresent() && isRun(entry.get())) {
            return ResponseEntity.ok(PolicyRunView.ofEntry(entry.get()));
        }
        return ResponseEntity.notFound().build();
    }

    /** Every run records where its output goes, one-off runs too; ordinary jobs never do. */
    private static boolean isRun(JobStoreEntry entry) {
        return isStoredPolicyRun(entry)
                || (entry.resultMeta() != null && entry.resultMeta().containsKey("externalOutput"));
    }

    private static boolean isStoredPolicyRun(JobStoreEntry entry) {
        return entry.resultMeta() != null && entry.resultMeta().containsKey("policyId");
    }

    @GetMapping("/runs")
    @Operation(
            summary = "List the caller's stored-policy runs",
            description =
                    "Returns the caller's in-flight and recently-finished stored-policy runs (within"
                            + " the run-retention window), optionally narrowed to one policy via"
                            + " `policyId` — a client following a single sweep polls this every"
                            + " second, and the unfiltered list grows with every other policy's"
                            + " runs. The frontend reconciles the unfiltered list on load so a run"
                            + " started before a refresh/crash is rediscovered and its outputs"
                            + " collected, rather than orphaned on the backend. Ad-hoc runs (no"
                            + " policy id) are excluded.")
    public List<PolicyRunView> listRuns(
            @RequestParam(name = "policyId", required = false) String policyId) {
        // Local runs first (they carry live step state); keyed by runId to dedupe shared entries.
        Map<String, PolicyRunView> byRunId = new LinkedHashMap<>();
        runRegistry.all().stream()
                .filter(run -> run.getPolicyId() != null)
                .filter(run -> policyId == null || policyId.equals(run.getPolicyId()))
                .filter(run -> ownedByCurrentUser(run.getRunId()))
                .forEach(run -> byRunId.put(run.getRunId(), PolicyRunView.of(run)));
        // Then runs from other nodes, read from the shared job store.
        String ownPrefix = jobOwnershipService.createScopedJobKey("");
        for (JobStoreEntry entry : jobStore.findByIdPrefix(ownPrefix)) {
            if (byRunId.containsKey(entry.jobId())) {
                continue;
            }
            Map<String, String> meta = entry.resultMeta();
            if (meta == null || !meta.containsKey("policyId")) {
                continue; // ad-hoc job, not a stored-policy run
            }
            if (policyId != null && !policyId.equals(meta.get("policyId"))) {
                continue;
            }
            if (ownedByCurrentUser(entry.jobId())) {
                byRunId.put(entry.jobId(), PolicyRunView.ofEntry(entry));
            }
        }
        return List.copyOf(byRunId.values());
    }

    /**
     * Whether the run is owned by the current user, derived purely from the existing scoping
     * methods: stripping then re-applying the scope reproduces the run's key only when its owner
     * prefix matches the caller's. No auth (single-user) owns everything. Avoids duplicating the
     * scoped-key format here.
     */
    private boolean ownedByCurrentUser(String runId) {
        return jobOwnershipService
                .createScopedJobKey(jobOwnershipService.extractJobId(runId))
                .equals(runId);
    }

    // --- Policy management ---

    @PostMapping(value = "/validate", consumes = MediaType.APPLICATION_JSON_VALUE)
    @Operation(
            summary = "Check whether a chain of steps can run",
            description =
                    "Reports which steps cannot accept what the step before them produces, without"
                            + " running anything or storing anything. Saving already rejects a"
                            + " chain whose steps cannot run; this answers the same question up"
                            + " front, and also returns the warnings and fan-out notes that saving"
                            + " does not.")
    public PipelineValidation.Response validateChain(
            @RequestBody PipelineValidation.Request request) {
        List<ToolDiagnostic> diagnostics =
                policyValidator.diagnoseChain(request.steps(), request.sourceFormat());
        return new PipelineValidation.Response(
                !ToolChainValidator.hasErrors(diagnostics), diagnostics);
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    @Operation(
            summary = "Create or update a policy",
            description =
                    "Stores a policy (trigger config + steps + output + metadata). A blank id is"
                            + " assigned; returns the stored policy with its id.")
    public ResponseEntity<Policy> savePolicy(@RequestBody Policy policy) {
        requirePolicyEditingAllowed();
        Policy owned =
                ClassificationStepPlanner.ensureClassificationFirst(
                        withStoredSecrets(resolveOwnership(policy)));
        stepSecrets.requireUnmasked(owned.steps());
        // Snapshot the previous version before saving so supporting files this edit dropped can
        // be cleaned up once nothing references them.
        Policy previous =
                owned.id() == null || owned.id().isBlank()
                        ? null
                        : policyStore.get(owned.id()).orElse(null);
        requireAccessibleSources(owned);
        requireAccessibleOutput(owned);
        try {
            policyValidator.validate(owned);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        Policy saved = policyStore.save(owned);
        assetCleaner.cleanupAfterSave(previous, saved);
        // Re-sync trigger registrations now so a new/changed folder-watch policy starts being
        // watched immediately instead of after the next reconcile sweep.
        policyTriggerManager.notifyPoliciesChanged();
        return ResponseEntity.ok(withMaskedSecrets(saved));
    }

    @PutMapping("/order")
    @Operation(
            summary = "Set the team's policy run order",
            description =
                    "Persists the team-wide order policies run in, from the given ordered list of"
                            + " policy ids (position → order). The per-trigger order shown in the UI"
                            + " is this one sequence filtered by trigger. Team-leader/admin only;"
                            + " ids outside the caller's team are ignored.")
    public ResponseEntity<Void> reorderPolicies(@RequestBody List<String> orderedPolicyIds) {
        requirePolicyEditingAllowed();
        policyStore.reorder(policyAccessGuard.teamForNewPolicy(), orderedPolicyIds);
        return ResponseEntity.noContent().build();
    }

    /**
     * Every {@code sourceId} a policy references must resolve to a source in the caller's team, so
     * a client can neither reference a non-existent source nor reach across teams to use another
     * team's connection. A bad reference is a client error.
     */
    private void requireAccessibleSources(Policy policy) {
        for (String sourceId : policy.sourceIds()) {
            boolean accessible =
                    sourceStore.get(sourceId).filter(sourceAccessGuard::canAccess).isPresent();
            if (!accessible) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Unknown or inaccessible source: " + sourceId);
            }
        }
    }

    /**
     * A policy's output destination is a {@link Source} used as a write target: it must resolve to
     * a source in the caller's team, so a client can neither reference a non-existent location nor
     * reach across teams to write to another team's. The editor is virtual and has no writable
     * location, so it can't be a destination. The config is then validated on this (request) thread
     * so an S3 destination's connection is authorization-checked against the caller - the async
     * delivery worker has no principal. A policy with no reference (inline / editor / one-off) has
     * nothing to check.
     */
    private void requireAccessibleOutput(Policy policy) {
        // A routing rule's destination is checked on exactly the same terms as a plain output: it
        // must resolve, be accessible, and not be the editor.
        Stream.concat(
                        policy.outputIds().stream(),
                        policy.routingRules().stream().map(RoutingRule::outputId))
                .distinct()
                .forEach(
                        outputId ->
                                requireAccessibleDestination(
                                        outputId, policy.steps(), policy.editor().allowed()));
    }

    private void requireAccessibleDestination(
            String outputId, List<PipelineStep> steps, boolean editorPolicy) {
        Source destination =
                sourceStore
                        .get(outputId)
                        .filter(sourceAccessGuard::canAccess)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.BAD_REQUEST,
                                                "Unknown or inaccessible output source: "
                                                        + outputId));
        if (editorPolicy && !destination.enabled()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "The output destination is disabled");
        }
        if (EditorSource.TYPE.equals(destination.type())) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "The editor can't be used as an output destination");
        }
        try {
            policyValidator.validateOutput(destination.toOutputSpec(), steps);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
    }

    /**
     * The policies surface serves only its own records: a processing-folder pair reads as not-found
     * here even for a caller who could reach it through its own route, so this API can never see,
     * rewrite, or half-tear-down a pair.
     */
    private boolean accessiblePolicySurface(Policy policy) {
        return Policy.SURFACE_POLICY.equals(policy.surface())
                && policyAccessGuard.canAccess(policy);
    }

    /**
     * Assign owner + owning team server-side. Create stamps the current user and their team; update
     * preserves the existing owner and team after verifying the policy belongs to the caller's team
     * — so the client can neither forge ownership/team on create nor reach across teams on update
     * (a policy in another team reads as not-found). The surface is stamped the same way: this
     * route writes only policy-surface rows.
     */
    private Policy resolveOwnership(Policy incoming) {
        String id = incoming.id();
        if (id != null && !id.isBlank()) {
            Policy existing = policyStore.get(id).orElse(null);
            if (existing != null) {
                if (!accessiblePolicySurface(existing)) {
                    throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No policy: " + id);
                }
                return withOwnerAndTeam(
                        incoming, existing.owner(), existing.teamId(), existing.surface());
            }
        }
        return withOwnerAndTeam(
                incoming,
                policyAccessGuard.ownerForNewPolicy(),
                policyAccessGuard.teamForNewPolicy(),
                Policy.SURFACE_POLICY);
    }

    private static Policy withOwnerAndTeam(
            Policy policy, String owner, Long teamId, String surface) {
        return new Policy(
                policy.id(),
                policy.name(),
                owner,
                policy.enabled(),
                policy.required(),
                policy.icon(),
                policy.inputs(),
                policy.steps(),
                policy.output(),
                policy.outputIds(),
                teamId,
                policy.editor(),
                surface,
                policy.routingRules());
    }

    /**
     * Output and step secrets never leave the server, even to a policy editor: reads return the
     * redaction sentinel instead.
     */
    private Policy withMaskedSecrets(Policy policy) {
        return withOutput(
                        policy,
                        new OutputSpec(
                                policy.output().type(),
                                SecretMasker.mask(policy.output().options())))
                .withSteps(stepSecrets.mask(policy.steps()));
    }

    /**
     * An edit that round-trips a masked read sends secrets back as the sentinel; restore them from
     * the stored policy so saving without re-typing keeps them (validation then runs against the
     * real values).
     */
    private Policy withStoredSecrets(Policy incoming) {
        if (incoming.id() == null || incoming.id().isBlank()) {
            return incoming;
        }
        return policyStore
                .get(incoming.id())
                .map(
                        existing ->
                                withOutput(
                                                incoming,
                                                new OutputSpec(
                                                        incoming.output().type(),
                                                        SecretMasker.restoreRedacted(
                                                                incoming.output().options(),
                                                                existing.output().options())))
                                        .withSteps(
                                                stepSecrets.restore(
                                                        incoming.steps(), existing.steps())))
                .orElse(incoming);
    }

    private static Policy withOutput(Policy policy, OutputSpec output) {
        return policy.withOutput(output);
    }

    /**
     * Creating, editing, pausing, or deleting any pipeline or policy needs the manager role for the
     * caller's team (see {@link PolicyManagementAuthority}). A team member without it may view and
     * run the team's pipelines but not change them, so every mutation endpoint ({@link
     * #savePolicy}, {@link #deletePolicy}, {@link #clearProcessedHistory}) calls this.
     */
    private void requirePolicyEditingAllowed() {
        if (!policyEditingAllowed()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Policies may only be created or modified by a team leader");
        }
    }

    /**
     * Sweeping a policy's configured sources requires the same role as managing policies: the sweep
     * operates on the team's configured sources using the server's stored connection credentials,
     * which makes it a policy-management capability rather than ordinary use, and team scoping on
     * its own does not express that. Deliberately narrower than it looks: it gates only the sweep,
     * not {@link #runStoredPolicy}, because running a policy over documents the caller supplied is
     * ordinary editor enforcement that every member performs on upload and export.
     */
    private void requirePolicySweepAllowed() {
        if (!applicationProperties.getSecurity().isEnableLogin()) {
            return;
        }
        if (!policyManagementAuthority.canTriggerPolicies()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Not permitted to run this policy against its configured sources");
        }
    }

    /**
     * Whether the caller may create/modify policies (a manager, or any operator when login off).
     */
    private boolean policyEditingAllowed() {
        return !applicationProperties.getSecurity().isEnableLogin()
                || policyManagementAuthority.canEditPolicies();
    }

    @GetMapping
    @Operation(
            summary = "List policies",
            description =
                    "Lists the policies belonging to the caller's team. Secret-bearing output"
                            + " options and step passwords are returned as a redaction sentinel,"
                            + " never their stored values.")
    public List<Policy> listPolicies() {
        return policyAccessGuard.visibleFrom(policyStore).stream()
                .map(this::withMaskedSecrets)
                .toList();
    }

    @GetMapping("/overview")
    @Operation(
            summary = "Pipelines overview",
            description =
                    "Returns the KPI strip plus one row per policy the caller's team owns, each with"
                            + " its referenced sources resolved to names, its pipeline steps, and a"
                            + " trigger/output summary. Backs the portal's all-pipelines surface.")
    public PoliciesOverviewResponse overview() {
        return policyOverviewService.overview();
    }

    @GetMapping("/triggers")
    @Operation(
            summary = "List available triggers",
            description =
                    "Lists each trigger kind with whether it needs a source and which source types"
                            + " it supports, so the UI can offer triggers and pair them with the"
                            + " right sources.")
    public List<TriggerInfo> triggers() {
        return policyTriggers.stream()
                .map(TriggerInfo::of)
                .sorted(Comparator.comparing(TriggerInfo::type))
                .toList();
    }

    @GetMapping("/permissions")
    @Operation(
            summary = "The caller's policy-management permissions",
            description =
                    "Whether the caller may create, edit, or delete pipelines and policies, so the UI"
                            + " can gate those controls; other team members may view but not change"
                            + " them.")
    public PolicyPermissions permissions() {
        return new PolicyPermissions(policyEditingAllowed());
    }

    /**
     * The caller's policy with its stored step secrets, for running it in-process. Applies the same
     * access check as {@link #getPolicy}; the result must never be returned over HTTP.
     */
    public Optional<Policy> accessiblePolicyForRun(String policyId) {
        return policyStore.get(policyId).filter(this::accessiblePolicySurface);
    }

    @GetMapping("/{policyId}")
    @Operation(
            summary = "Get a policy by id",
            description =
                    "Secret-bearing output options and step passwords are returned as a"
                            + " redaction sentinel, never their stored values; an edit that sends"
                            + " the sentinel back keeps them.")
    public ResponseEntity<Policy> getPolicy(@PathVariable String policyId) {
        return policyStore
                .get(policyId)
                .filter(this::accessiblePolicySurface)
                .map(this::withMaskedSecrets)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @DeleteMapping("/{policyId}")
    @Operation(summary = "Delete a policy by id")
    public ResponseEntity<Void> deletePolicy(@PathVariable String policyId) {
        requirePolicyEditingAllowed();
        // Scope to the caller's team: a policy in another team reads as not-found.
        Policy policy =
                policyStore.get(policyId).filter(this::accessiblePolicySurface).orElse(null);
        if (policy == null) {
            return ResponseEntity.notFound().build();
        }
        if (policyStore.delete(policyId)) {
            processedLedger.clearPolicy(policyId);
            assetCleaner.cleanupAfterDelete(policy);
            // Cancel any now-orphaned folder watch promptly rather than leaving the WatchKey open
            // until the next reconcile sweep.
            policyTriggerManager.notifyPoliciesChanged();
            return ResponseEntity.noContent().build();
        }
        return ResponseEntity.notFound().build();
    }

    @DeleteMapping("/{policyId}/processed-history")
    @Operation(
            summary = "Clear a policy's processed-file history",
            description =
                    "Forgets which source files this policy has already processed, so its next"
                            + " sweep reprocesses everything currently in its sources. Does not"
                            + " touch the files themselves.")
    public ResponseEntity<Void> clearProcessedHistory(@PathVariable String policyId) {
        requirePolicyEditingAllowed();
        // Scope to the caller's team: a policy in another team reads as not-found.
        boolean accessible =
                policyStore.get(policyId).filter(this::accessiblePolicySurface).isPresent();
        if (!accessible) {
            return ResponseEntity.notFound().build();
        }
        processedLedger.clearPolicy(policyId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping(value = "/{policyId}/run", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(
            summary = "Run a stored policy",
            description =
                    "Runs the stored policy's pipeline on the supplied files (primary documents"
                            + " under 'fileInput', supporting files under 'assets[i].key' /"
                            + " 'assets[i].file' - only for bindings the policy does not already"
                            + " store). Runs regardless of the policy's enabled flag, which only"
                            + " gates automatic triggering. A single-document run may also send its"
                            + " own opaque 'fileId', which is recorded against any failure so the"
                            + " caller can resolve it back to that document. Returns a run id.")
    public ResponseEntity<JobResponse<Void>> runStoredPolicy(
            @PathVariable String policyId, @Valid @ModelAttribute PolicyRunFiles files)
            throws IOException {
        Policy policy =
                policyStore
                        .get(policyId)
                        .filter(this::accessiblePolicySurface)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.NOT_FOUND, "No policy: " + policyId));
        requireAccessibleOutput(policy);
        try {
            policyValidator.validateEditorOutput(policy);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
        stampPolicyAudit(policy.toDefinition());
        PolicyInputs uploads = toInputs(files);
        String runId =
                startOnUploads(
                                uploads,
                                () ->
                                        policyRunner.runWith(
                                                policy,
                                                uploads,
                                                PolicyProgressListener.NOOP,
                                                documentReferenceFor(files, uploads)))
                        .runId();
        return ResponseEntity.accepted().body(new JobResponse<>(true, runId, null));
    }

    @PostMapping("/{policyId}/trigger")
    @Operation(
            summary = "Run a stored policy against its sources",
            description =
                    "Pulls the policy's configured sources and runs the pipeline now, regardless of"
                            + " the enabled flag (which only gates automatic triggering). Returns"
                            + " the ids of the runs started (poll the run-status endpoint for each)"
                            + " plus what the sweep skipped - already-processed, parked-by-failure,"
                            + " and in-flight counts - so an empty result explains itself. Requires"
                            + " the policy-management role.")
    public ResponseEntity<SweepOutcome> trigger(@PathVariable String policyId) {
        requirePolicySweepAllowed();
        Policy policy =
                policyStore
                        .get(policyId)
                        .filter(this::accessiblePolicySurface)
                        .orElseThrow(
                                () ->
                                        new ResponseStatusException(
                                                HttpStatus.NOT_FOUND, "No policy: " + policyId));
        return ResponseEntity.accepted().body(policyRunner.run(policy, SweepKind.USER));
    }

    private static void requireRunnable(PipelineDefinition definition) {
        if (definition.steps().isEmpty()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Pipeline definition has no steps");
        }
    }

    /**
     * Stamp this run's policy name and step endpoints onto the current request so the audit aspect
     * can label the event as the policy it ran (rather than the generic {@code /run} endpoint) and
     * record which tools it executed. No-op outside a web request.
     */
    private static void stampPolicyAudit(PipelineDefinition definition) {
        if (definition == null
                || !(RequestContextHolder.getRequestAttributes()
                        instanceof ServletRequestAttributes attrs)) {
            return;
        }
        HttpServletRequest request = attrs.getRequest();
        if (definition.name() != null && !definition.name().isBlank()) {
            request.setAttribute(AuditContext.REQ_ATTR_POLICY_NAME, definition.name());
        }
        List<String> steps =
                definition.steps().stream()
                        .map(PipelineStep::operation)
                        .filter(op -> op != null && !op.isBlank())
                        .toList();
        if (!steps.isEmpty()) {
            request.setAttribute(AuditContext.REQ_ATTR_POLICY_STEPS, steps);
        }
    }

    /**
     * Authorization-check an ad-hoc run's steps and output while the caller's principal is present
     * (this request thread). The worker thread that later runs and delivers carries no security
     * context, so a connection-access check would be skipped there; without this gate a caller
     * could reference another tenant's connection by id and write to it, or make the server call it
     * with its stored credentials (confused deputy). Stored policies are covered by save-time
     * {@link PolicyValidator#validate} instead.
     */
    private void validateAdHocRun(PipelineDefinition definition) {
        try {
            // Steps get the same treatment as the output, and for the same reason: an integration
            // step dereferences its connection by id on a principal-less worker thread, so this
            // request thread is the only place that reference can be checked against the caller.
            policyValidator.validateRunnableSteps(definition.steps());
            policyValidator.validateSteps(definition.steps());
            // Every destination is checked; an ad-hoc run with no destinations validates nothing.
            for (OutputSpec output : definition.outputs()) {
                policyValidator.validateOutput(output, definition.steps());
            }
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
    }

    /**
     * Ad-hoc runs (AI / one-off pipelines) are still editor activity, so their supplied documents
     * feed the same virtual editor source as stored editor policies, counted against the caller's
     * team. A run with no primary documents (generator pipeline) records nothing.
     */
    private void recordEditorDocs(PolicyInputs inputs) {
        docCounter.record(
                EditorSource.counterKey(sourceAccessGuard.currentTeamId()),
                inputs.primary().size());
    }

    /**
     * Resolve a test run's stored {@code asset:<id>} bindings from the saved policy the builder is
     * editing, so their bytes need not be re-uploaded. Scoped to that policy (the resolver loads
     * only the assets it references, in its own team) and gated to policy editors - the same
     * authority that can read asset bytes - so a member can't rebind a policy's stored asset into
     * an ad-hoc step to read it back. A blank id (an unsaved pipeline has no stored bindings) or an
     * inaccessible policy leaves the run-supplied inputs untouched.
     */
    private PolicyInputs resolveStoredAssets(String policyId, PolicyInputs inputs) {
        return testedPolicy(policyId)
                .map(policy -> assetResolver.resolve(policy, inputs))
                .orElse(inputs);
    }

    /**
     * A test run sends the saved policy's steps as read, so their passwords arrive as the sentinel.
     * Restore them under the same rule as its stored assets; a sentinel left over is rejected
     * rather than run as the password.
     */
    private PipelineDefinition withStoredStepSecrets(
            String policyId, PipelineDefinition requested) {
        PipelineDefinition definition =
                testedPolicy(policyId)
                        .map(
                                policy ->
                                        new PipelineDefinition(
                                                requested.name(),
                                                stepSecrets.restore(
                                                        requested.steps(), policy.steps()),
                                                requested.outputs()))
                        .orElse(requested);
        stepSecrets.requireUnmasked(definition.steps());
        return definition;
    }

    private Optional<Policy> testedPolicy(String policyId) {
        if (policyId == null || policyId.isBlank() || !policyEditingAllowed()) {
            return Optional.empty();
        }
        return policyStore.get(policyId).filter(this::accessiblePolicySurface);
    }

    /**
     * Turn the typed run files into engine {@link PolicyInputs}: the primary documents plus the
     * named supporting-file store, where each asset's {@code key} is the name a step references
     * from its {@code fileParameters}. Assets sharing a key are grouped, so a key may carry several
     * files.
     */
    private PolicyInputs toInputs(PolicyRunFiles files) throws IOException {
        List<Resource> primary = new ArrayList<>();
        Map<String, List<Resource>> supportingFiles = new LinkedHashMap<>();
        try {
            if (files.getFileInput() != null) {
                for (MultipartFile file : files.getFileInput()) {
                    Resource resource = toResource(file);
                    if (resource != null) {
                        primary.add(resource);
                    }
                }
            }
            for (NamedAsset asset : files.getAssets()) {
                Resource resource = toResource(asset.getFile());
                if (resource != null) {
                    supportingFiles
                            .computeIfAbsent(asset.getKey(), key -> new ArrayList<>())
                            .add(resource);
                }
            }
        } catch (IOException | RuntimeException e) {
            deleteUploads(new PolicyInputs(primary, supportingFiles));
            throw e;
        }
        return new PolicyInputs(primary, supportingFiles);
    }

    /**
     * Starts a run on spooled uploads and deletes them once it settles, or straight away if {@code
     * start} throws. {@code start} must not throw once the run is submitted, or the uploads are
     * deleted under it.
     */
    private static PolicyRunHandle startOnUploads(
            PolicyInputs uploads, Supplier<PolicyRunHandle> start) {
        PolicyRunHandle handle;
        try {
            handle = start.get();
        } catch (RuntimeException e) {
            deleteUploads(uploads);
            throw e;
        }
        handle.completion().whenComplete((run, error) -> deleteUploads(uploads));
        return handle;
    }

    private static void deleteUploads(PolicyInputs uploads) {
        List<Resource> all = new ArrayList<>(uploads.primary());
        uploads.supportingFiles().values().forEach(all::addAll);
        for (Resource upload : all) {
            if (upload instanceof InternalApiClient.TempFileResource spooled) {
                spooled.getTempFile().close();
            }
        }
    }

    /**
     * Only for a single-document run: an incident holds one file reference, so naming one of
     * several would attribute the failure to whichever bound first. Counted off resolved inputs,
     * not parts.
     *
     * <p>Refused for several, not for none. An empty upload resolves to no input at all, and
     * dropping the reference there filed its failure against no document, which is the one thing
     * the bell will not show: a caller that named one file named it whether or not it had bytes.
     */
    private static String documentReferenceFor(PolicyRunFiles files, PolicyInputs inputs) {
        String fileId = files.getFileId();
        if (fileId == null || fileId.isBlank() || inputs.primary().size() > 1) {
            return null;
        }
        return fileId;
    }

    private PolicyProgressListener streamListener(SseEmitter emitter) {
        return new PolicyProgressListener() {
            @Override
            public void onStepStart(int stepIndex, int stepCount, String operation) {
                sendEvent(emitter, "step", stepEvent("started", stepIndex, stepCount, operation));
            }

            @Override
            public void onStepComplete(int stepIndex, int stepCount, String operation) {
                sendEvent(emitter, "step", stepEvent("completed", stepIndex, stepCount, operation));
            }
        };
    }

    private static Map<String, Object> stepEvent(
            String phase, int stepIndex, int stepCount, String operation) {
        return Map.of(
                "phase", phase,
                "stepIndex", stepIndex,
                "stepCount", stepCount,
                "operation", operation);
    }

    private static String terminalEventName(PolicyRun run) {
        PolicyRunStatus status = run.getStatus();
        return switch (status) {
            case COMPLETED -> "completed";
            case FAILED -> "failed";
            case CANCELLED -> "cancelled";
            case WAITING_FOR_INPUT -> "waiting";
            default -> "ended";
        };
    }

    private void sendEvent(SseEmitter emitter, String name, Object data) {
        try {
            emitter.send(SseEmitter.event().name(name).data(data, MediaType.APPLICATION_JSON));
        } catch (IOException | IllegalStateException e) {
            // Client gone or emitter closed. The run continues and outputs stay downloadable via
            // the job endpoints.
            log.debug("Dropping policy SSE event '{}': {}", name, e.getMessage());
        }
    }

    /** Spool a single uploaded file to a managed temp file, preserving its name; null if empty. */
    private Resource toResource(MultipartFile file) throws IOException {
        if (file == null || file.isEmpty()) {
            return null;
        }
        TempFile tempFile = tempFileManager.createManagedTempFile("policy-run");
        try {
            file.transferTo(tempFile.getPath());
        } catch (IOException | RuntimeException e) {
            tempFile.close();
            throw e;
        }
        return new InternalApiClient.TempFileResource(
                tempFile, Filenames.toSimpleFileName(file.getOriginalFilename()));
    }
}
