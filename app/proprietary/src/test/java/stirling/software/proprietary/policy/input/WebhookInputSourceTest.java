package stirling.software.proprietary.policy.input;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.Resource;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.util.FileReadinessChecker;
import stirling.software.proprietary.policy.ledger.ClaimState;
import stirling.software.proprietary.policy.ledger.InProcessProcessedLedger;
import stirling.software.proprietary.policy.ledger.ProcessedFileStatus;
import stirling.software.proprietary.policy.model.InputSpec;
import stirling.software.proprietary.policy.webhook.SharedWebhookSpool;
import stirling.software.proprietary.policy.webhook.SharedWebhookSpool.Delivery;
import stirling.software.proprietary.policy.webhook.WebhookConfig;
import stirling.software.proprietary.policy.webhook.WebhookSpool;

@ExtendWith(MockitoExtension.class)
class WebhookInputSourceTest {

    private static final String POLICY = "p1";
    private static final String WEBHOOK_ID = "testwebhookid1234";

    @Mock private FileReadinessChecker readinessChecker;

    @TempDir Path tempDir;

    private WebhookSpool spool;
    private WebhookInputSource source;
    private InProcessProcessedLedger ledger;
    private RecordingContext ctx;

    @BeforeEach
    void setUp() {
        spool = new WebhookSpool(tempDir.resolve("spool"));
        source = new WebhookInputSource(spool, readinessChecker);
        ledger = new InProcessProcessedLedger();
        ctx = new RecordingContext();
        lenient().when(readinessChecker.isReady(any())).thenReturn(true);
        lenient().when(readinessChecker.isNameAllowed(any())).thenReturn(true);
    }

    private static InputSpec spec(String mode) {
        return new InputSpec(
                "webhook",
                Map.of("webhookId", WEBHOOK_ID, "signingSecret", "secret", "mode", mode));
    }

    @Test
    void consumeRemovesTheDeliveryOnceProcessed() throws IOException {
        Path delivered = spool.store(WEBHOOK_ID, "doc.pdf", "data".getBytes());

        List<ResolvedInput> work = source.resolve(spec("consume"), ctx);

        assertEquals(1, work.size());
        assertEquals("doc.pdf", work.get(0).inputs().primary().get(0).getFilename());
        assertTrue(Files.exists(delivered));
        assertTrue(source.resolve(spec("consume"), ctx).isEmpty());

        work.get(0).onComplete().accept(true);
        assertTrue(Files.notExists(delivered));
        assertTrue(source.resolve(spec("consume"), ctx).isEmpty());
    }

    @Test
    void aFailedRunLeavesTheDeliveryInPlace() throws IOException {
        Path delivered = spool.store(WEBHOOK_ID, "doc.pdf", "data".getBytes());

        List<ResolvedInput> work = source.resolve(spec("consume"), ctx);
        work.get(0).onComplete().accept(false);

        assertTrue(Files.exists(delivered));
    }

    @Test
    void nothingDeliveredIsAnEmptySourceNotAnError() throws IOException {
        List<ResolvedInput> work = source.resolve(spec("consume"), ctx);
        assertTrue(work.isEmpty());
        assertTrue(ctx.present.isEmpty());
    }

    @Test
    void validateRejectsMissingIdOrSecret() {
        assertThrows(
                IllegalArgumentException.class,
                () -> source.validate(new InputSpec("webhook", Map.of("signingSecret", "s"))));
        assertThrows(
                IllegalArgumentException.class,
                () -> source.validate(new InputSpec("webhook", Map.of("webhookId", WEBHOOK_ID))));
    }

    @Test
    void prepareMintsIdAndSecretOnCreate() {
        Map<String, Object> prepared =
                source.prepareOptionsForSave(Map.of("mode", "consume"), true);

        String id = prepared.get(WebhookConfig.WEBHOOK_ID_OPTION).toString();
        String secret = prepared.get(WebhookConfig.SIGNING_SECRET_OPTION).toString();
        assertFalse(id.isBlank());
        assertFalse(secret.isBlank());
        assertEquals("consume", prepared.get("mode"));
        Map<String, Object> other = source.prepareOptionsForSave(Map.of(), true);
        assertNotEquals(id, other.get(WebhookConfig.WEBHOOK_ID_OPTION).toString());
    }

    @Test
    void prepareLeavesAnExistingWebhookUntouchedOnEdit() {
        Map<String, Object> existing = Map.of("webhookId", WEBHOOK_ID, "signingSecret", "keepme");

        Map<String, Object> prepared = source.prepareOptionsForSave(existing, false);

        assertEquals(WEBHOOK_ID, prepared.get("webhookId"));
        assertEquals("keepme", prepared.get("signingSecret"));
    }

    @Test
    void prepareIgnoresClientSuppliedIdAndSecretOnCreate() {
        Map<String, Object> prepared =
                source.prepareOptionsForSave(
                        Map.of("webhookId", "client-chosen-id", "signingSecret", "weak"), true);

        assertNotEquals("client-chosen-id", prepared.get(WebhookConfig.WEBHOOK_ID_OPTION));
        assertNotEquals("weak", prepared.get(WebhookConfig.SIGNING_SECRET_OPTION));
    }

    @Test
    void inACluster_aDeliveryRunsOnceOnAnyNodeAndIsThenRemoved() throws IOException {
        FakeSharedSpool shared = new FakeSharedSpool();
        WebhookInputSource otherNode =
                new WebhookInputSource(
                        new WebhookSpool(tempDir.resolve("other")), readinessChecker);
        ReflectionTestUtils.setField(source, "sharedSpool", shared);
        ReflectionTestUtils.setField(otherNode, "sharedSpool", shared);
        shared.store(WEBHOOK_ID, "doc.pdf", "data".getBytes());

        List<ResolvedInput> work = otherNode.resolve(spec("consume"), ctx);
        assertTrue(source.resolve(spec("consume"), ctx).isEmpty());
        assertEquals(1, work.size());
        Resource document = work.get(0).inputs().primary().get(0);
        assertEquals("doc.pdf", document.getFilename());
        assertEquals("data", document.getContentAsString(StandardCharsets.UTF_8));

        work.get(0).onComplete().accept(true);
        assertTrue(shared.contents.isEmpty());
    }

    @Test
    void inACluster_aFailedRunKeepsTheDelivery() throws IOException {
        FakeSharedSpool shared = new FakeSharedSpool();
        ReflectionTestUtils.setField(source, "sharedSpool", shared);
        shared.store(WEBHOOK_ID, "doc.pdf", "data".getBytes());

        source.resolve(spec("consume"), ctx).get(0).onComplete().accept(false);

        assertEquals(1, shared.contents.size());
    }

    @Test
    void inACluster_aFileTypeThatIsNotAllowedIsSkipped() throws IOException {
        FakeSharedSpool shared = new FakeSharedSpool();
        ReflectionTestUtils.setField(source, "sharedSpool", shared);
        Delivery delivery = shared.store(WEBHOOK_ID, "notes.txt", "data".getBytes());
        when(readinessChecker.isNameAllowed(delivery.name())).thenReturn(false);

        assertTrue(source.resolve(spec("consume"), ctx).isEmpty());
        assertEquals(1, shared.contents.size());
    }

    @Test
    void inACluster_aProcessedDeliveryThatCouldNotBeRemovedIsRemovedByTheNextSweep()
            throws IOException {
        FakeSharedSpool shared = new FakeSharedSpool();
        ReflectionTestUtils.setField(source, "sharedSpool", shared);
        shared.store(WEBHOOK_ID, "doc.pdf", "data".getBytes());
        ResolvedInput work = source.resolve(spec("consume"), ctx).get(0);

        shared.removable = false;
        work.onComplete().accept(true);
        assertEquals(1, shared.contents.size());

        shared.removable = true;
        assertTrue(source.resolve(spec("consume"), ctx).isEmpty());
        assertTrue(shared.contents.isEmpty());
    }

    @Test
    void inACluster_aDeliveryWaitingForItsTurnIsNotRemoved() throws IOException {
        FakeSharedSpool shared = new FakeSharedSpool();
        ReflectionTestUtils.setField(source, "sharedSpool", shared);
        shared.store(WEBHOOK_ID, "doc.pdf", "data".getBytes());

        ctx.refuseClaims = true; // As when only another file is being retried
        assertTrue(source.resolve(spec("consume"), ctx).isEmpty());
        assertEquals(1, shared.contents.size());

        ctx.refuseClaims = false;
        assertEquals(1, source.resolve(spec("consume"), ctx).size());
    }

    private static final class FakeSharedSpool implements SharedWebhookSpool {
        private final Map<Delivery, byte[]> contents = new LinkedHashMap<>();
        private boolean removable = true;

        @Override
        public Delivery store(String webhookId, String filename, byte[] content) {
            Delivery delivery =
                    new Delivery(
                            "0".repeat(32) + "-" + filename,
                            "file-" + contents.size(),
                            content.length,
                            0);
            contents.put(delivery, content);
            return delivery;
        }

        @Override
        public List<Delivery> list(String webhookId) {
            return List.copyOf(contents.keySet());
        }

        @Override
        public InputStream open(Delivery delivery) {
            return new ByteArrayInputStream(contents.get(delivery));
        }

        @Override
        public void remove(String webhookId, Delivery delivery) {
            if (removable) {
                contents.remove(delivery);
            }
        }
    }

    private class RecordingContext implements ResolveContext {

        private final List<String> present = new ArrayList<>();
        private boolean refuseClaims;

        @Override
        public boolean claim(String identity, String gate, Supplier<String> contentHash) {
            return !refuseClaims && ledger.claim(POLICY, identity, gate, contentHash);
        }

        @Override
        public void settle(
                String identity, String finalGate, String finalContentHash, boolean success) {
            ledger.settle(POLICY, identity, finalGate, finalContentHash, success);
        }

        @Override
        public boolean allSettledDone(String identity) {
            return ledger.allSettledDone(identity);
        }

        @Override
        public boolean settledDoneHere(String identity) {
            ClaimState state = ledger.statesFor(POLICY, List.of(identity)).get(identity);
            return state != null && state.status() == ProcessedFileStatus.DONE;
        }

        @Override
        public void reportPresent(Collection<String> identities) {
            present.addAll(identities);
        }
    }
}
