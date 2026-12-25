package stirling.software.proprietary.policy.source;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.service.UserServiceInterface;
import stirling.software.common.util.FileReadinessChecker;
import stirling.software.proprietary.document.conditions.Condition;
import stirling.software.proprietary.document.conditions.ConditionInput;
import stirling.software.proprietary.policy.config.PolicyAccessGuard;
import stirling.software.proprietary.policy.config.PolicyManagementAuthority;
import stirling.software.proprietary.policy.input.InputSource;
import stirling.software.proprietary.policy.input.WebhookInputSource;
import stirling.software.proprietary.policy.model.OutputSpec;
import stirling.software.proprietary.policy.model.PipelineInput;
import stirling.software.proprietary.policy.model.PipelineStep;
import stirling.software.proprietary.policy.model.Policy;
import stirling.software.proprietary.policy.model.RoutingRule;
import stirling.software.proprietary.policy.output.PolicyOutputSink;
import stirling.software.proprietary.policy.store.InProcessPolicyStore;
import stirling.software.proprietary.policy.store.PolicyStore;
import stirling.software.proprietary.policy.trigger.PolicyTriggerManager;
import stirling.software.proprietary.policy.webhook.WebhookSpool;
import stirling.software.proprietary.util.SecretMasker;

/**
 * Tests for {@link SourceController}'s delete guard: a source still referenced by a policy is
 * protected (409), while an unreferenced one is removed. Login is disabled, so editing and team
 * scoping pass through and the reference check is exercised on its own.
 */
class SourceControllerTest {

    private final SourceStore sourceStore = new InProcessSourceStore();
    private final PolicyStore policyStore = new InProcessPolicyStore();
    private PolicyTriggerManager triggerManager;
    private SourceController controller;
    private SourceController webhookController;
    private final PolicyOutputSink vectorSink = mock(PolicyOutputSink.class);

    @TempDir Path tempDir;

    @BeforeEach
    void setUp() {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().setEnableLogin(false);
        UserServiceInterface userService = mock(UserServiceInterface.class);
        PolicyManagementAuthority authority = mock(PolicyManagementAuthority.class);
        SourceAccessGuard sourceGuard = new SourceAccessGuard(userService, properties, authority);
        PolicyAccessGuard policyGuard = new PolicyAccessGuard(userService, properties, authority);
        SourceOverviewService overviewService =
                new SourceOverviewService(
                        sourceStore,
                        policyStore,
                        sourceGuard,
                        policyGuard,
                        new InProcessSourceDocCounter());
        triggerManager = mock(PolicyTriggerManager.class);
        // A permissive input source so config validation passes and save can be exercised.
        InputSource folderInput = mock(InputSource.class);
        when(folderInput.supports(any()))
                .thenAnswer(
                        invocation ->
                                !"vectordb"
                                        .equals(
                                                ((stirling.software.proprietary.policy.model
                                                                        .InputSpec)
                                                                invocation.getArgument(0))
                                                        .type()));
        when(vectorSink.supports(any()))
                .thenAnswer(
                        invocation ->
                                "vectordb".equals(((OutputSpec) invocation.getArgument(0)).type()));
        when(folderInput.prepareOptionsForSave(any(), anyBoolean()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        controller =
                new SourceController(
                        sourceStore,
                        sourceGuard,
                        overviewService,
                        policyStore,
                        policyGuard,
                        authority,
                        triggerManager,
                        properties,
                        List.of(folderInput),
                        List.of(vectorSink));
        WebhookInputSource webhookInput =
                new WebhookInputSource(new WebhookSpool(tempDir), mock(FileReadinessChecker.class));
        webhookController =
                new SourceController(
                        sourceStore,
                        sourceGuard,
                        overviewService,
                        policyStore,
                        policyGuard,
                        authority,
                        triggerManager,
                        properties,
                        List.of(webhookInput),
                        List.of());
    }

    @Test
    void savesAnOutputOnlySourceWithoutAnInputHandler() {
        Source source =
                new Source(
                        null,
                        "Knowledge",
                        "vectordb",
                        Map.of("connectionId", "42", "collection", "Documents"),
                        true,
                        null,
                        null);
        Source saved = controller.save(source).getBody();
        assertEquals("vectordb", saved.type());
        org.mockito.Mockito.verify(vectorSink).validate(source.toOutputSpec());
    }

    @Test
    void creatingAWebhookRevealsItsSecretOnceThenMasks() {
        Source created =
                webhookController
                        .save(
                                new Source(
                                        null,
                                        "Partner uploads",
                                        "webhook",
                                        Map.of("mode", "consume"),
                                        true,
                                        null,
                                        null))
                        .getBody();

        String secret = String.valueOf(created.options().get("signingSecret"));
        String webhookId = String.valueOf(created.options().get("webhookId"));
        assertNotEquals(SecretMasker.REDACTED, secret);
        assertFalse(secret.isBlank());
        assertFalse(webhookId.isBlank());

        Source read = webhookController.get(created.id()).getBody();
        assertEquals(SecretMasker.REDACTED, read.options().get("signingSecret"));
        assertEquals(webhookId, read.options().get("webhookId"));
    }

    @Test
    void aWebhookKeepsItsOwnIdAndCannotTakeAnother() {
        Source mine = webhookController.save(webhook(null, Map.of())).getBody();
        Source other = webhookController.save(webhook(null, Map.of())).getBody();
        Object otherId = other.options().get("webhookId");

        assertEquals(
                mine.options().get("webhookId"),
                webhookController
                        .save(webhook(mine.id(), mine.options()))
                        .getBody()
                        .options()
                        .get("webhookId"));

        Map<String, Object> taken = Map.of("webhookId", otherId, "signingSecret", "mine");
        Source folder = sourceStore.save(folderSource());
        for (String id : List.of(mine.id(), folder.id())) {
            ResponseStatusException ex =
                    assertThrows(
                            ResponseStatusException.class,
                            () -> webhookController.save(webhook(id, taken)));
            assertEquals(400, ex.getStatusCode().value());
        }
        assertNotEquals(
                otherId,
                webhookController
                        .save(webhook("not-stored-yet", taken))
                        .getBody()
                        .options()
                        .get("webhookId"));
    }

    private static Source webhook(String id, Map<String, Object> options) {
        return new Source(id, "Uploads", "webhook", options, true, null, null);
    }

    @Test
    void deletingAReferencedSourceConflicts() {
        Source source = sourceStore.save(folderSource());
        policyStore.save(policyReferencing("Redact incoming", source.id()));

        ResponseStatusException ex =
                assertThrows(ResponseStatusException.class, () -> controller.delete(source.id()));

        assertEquals(409, ex.getStatusCode().value());
        assertTrue(sourceStore.get(source.id()).isPresent());
    }

    @Test
    void deletingARoutingDestinationConflicts() {
        Source destination = sourceStore.save(folderSource());
        policyStore.save(policyRoutingTo("Route confidential", destination.id()));

        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class, () -> controller.delete(destination.id()));

        // Without the guard the rule would go unresolved at run time and its documents would be
        // delivered to the policy's ordinary fallback destination instead.
        assertEquals(409, ex.getStatusCode().value());
        assertTrue(sourceStore.get(destination.id()).isPresent());
    }

    @Test
    void deletingAnUnreferencedSourceSucceeds() {
        Source source = sourceStore.save(folderSource());

        ResponseEntity<Void> response = controller.delete(source.id());

        assertEquals(204, response.getStatusCode().value());
        assertTrue(sourceStore.get(source.id()).isEmpty());
        // A deletable source is referenced by no policy, so no watch registration can change.
        verify(triggerManager, never()).notifyPoliciesChanged();
    }

    @Test
    void savingASourceReSyncsTriggerRegistrations() {
        controller.save(folderSource());

        verify(triggerManager).notifyPoliciesChanged();
    }

    @Test
    void deletingAMissingSourceIsNotFound() {
        assertEquals(404, controller.delete("nope").getStatusCode().value());
    }

    @Test
    void documentCountsForTheEditorReturnsTheTeamSeries() {
        ResponseEntity<List<Long>> response = controller.documentCounts(EditorSource.ID);

        assertEquals(200, response.getStatusCode().value());
        assertEquals(30, response.getBody().size());
    }

    @Test
    void theEditorIsBuiltInAndCannotBeDeleted() {
        ResponseStatusException ex =
                assertThrows(
                        ResponseStatusException.class, () -> controller.delete(EditorSource.ID));

        assertEquals(400, ex.getStatusCode().value());
    }

    @Test
    void theEditorIsBuiltInAndCannotBeSaved() {
        Source editor = new Source(null, "Editor", "editor", Map.of(), true, null, null);

        ResponseStatusException ex =
                assertThrows(ResponseStatusException.class, () -> controller.save(editor));

        assertEquals(400, ex.getStatusCode().value());
    }

    @Test
    void readsReturnSecretsAsTheRedactionSentinel() {
        Source saved = sourceStore.save(s3Source("shh"));

        Source read = controller.get(saved.id()).getBody();

        assertEquals(SecretMasker.REDACTED, read.options().get("secretAccessKey"));
        assertEquals("AKIAEXAMPLE", read.options().get("accessKeyId"));
        // The store itself keeps the real value.
        assertEquals(
                "shh", sourceStore.get(saved.id()).orElseThrow().options().get("secretAccessKey"));
    }

    @Test
    void savingTheSentinelBackKeepsTheStoredSecret() {
        Source saved = sourceStore.save(s3Source("shh"));

        Source edited =
                new Source(
                        saved.id(),
                        "Renamed",
                        saved.type(),
                        Map.of(
                                "bucket", "inbox",
                                "accessKeyId", "AKIAEXAMPLE",
                                "secretAccessKey", SecretMasker.REDACTED),
                        true,
                        saved.owner(),
                        saved.teamId());
        Source response = controller.save(edited).getBody();

        assertEquals(
                "shh", sourceStore.get(saved.id()).orElseThrow().options().get("secretAccessKey"));
        // The save response is masked too; only the store sees the real value.
        assertEquals(SecretMasker.REDACTED, response.options().get("secretAccessKey"));
    }

    @Test
    void savingANewSecretReplacesTheStoredOne() {
        Source saved = sourceStore.save(s3Source("old-secret"));

        Source edited =
                new Source(
                        saved.id(),
                        saved.name(),
                        saved.type(),
                        Map.of(
                                "bucket", "inbox",
                                "accessKeyId", "AKIAEXAMPLE",
                                "secretAccessKey", "new-secret"),
                        true,
                        saved.owner(),
                        saved.teamId());
        controller.save(edited);

        assertEquals(
                "new-secret",
                sourceStore.get(saved.id()).orElseThrow().options().get("secretAccessKey"));
    }

    private static Source s3Source(String secret) {
        return new Source(
                null,
                "Bucket intake",
                "s3",
                Map.of(
                        "bucket", "inbox",
                        "accessKeyId", "AKIAEXAMPLE",
                        "secretAccessKey", secret),
                true,
                "owner",
                null);
    }

    private static Source folderSource() {
        return new Source(
                null, "Claims intake", "folder", Map.of("directory", "/in"), true, "owner", null);
    }

    private static Policy policyRoutingTo(String name, String destinationId) {
        return new Policy(
                null,
                name,
                "owner",
                true,
                false,
                "",
                List.of(),
                List.of(new PipelineStep("/api/v1/misc/compress-pdf", Map.of())),
                OutputSpec.inline(),
                List.of(),
                null,
                null,
                Policy.SURFACE_POLICY,
                List.of(
                        new RoutingRule(
                                new Condition.MatchesAny(
                                        new ConditionInput.DocumentField("classification.labels"),
                                        List.of("confidential")),
                                destinationId)));
    }

    private static Policy policyReferencing(String name, String sourceId) {
        return new Policy(
                null,
                name,
                "owner",
                true,
                List.of(PipelineInput.manual(sourceId)),
                List.of(new PipelineStep("/api/v1/misc/compress-pdf", Map.of())),
                OutputSpec.inline());
    }
}
