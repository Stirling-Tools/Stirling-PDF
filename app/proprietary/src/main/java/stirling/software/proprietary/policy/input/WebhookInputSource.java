package stirling.software.proprietary.policy.input;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.util.FileReadinessChecker;
import stirling.software.proprietary.policy.ledger.FolderIdentities;
import stirling.software.proprietary.policy.model.InputSpec;
import stirling.software.proprietary.policy.model.PolicyInputs;
import stirling.software.proprietary.policy.source.Source;
import stirling.software.proprietary.policy.webhook.SharedWebhookSpool;
import stirling.software.proprietary.policy.webhook.SharedWebhookSpool.Delivery;
import stirling.software.proprietary.policy.webhook.WebhookConfig;
import stirling.software.proprietary.policy.webhook.WebhookIds;
import stirling.software.proprietary.policy.webhook.WebhookSpool;

@Slf4j
@Service
@RequiredArgsConstructor
public class WebhookInputSource implements InputSource {

    static final String TYPE = "webhook";

    private final WebhookSpool spool;
    private final FileReadinessChecker readinessChecker;

    // Present only in a cluster; without it deliveries wait on this node's disk.
    @Autowired(required = false)
    private SharedWebhookSpool sharedSpool;

    @Override
    public String type() {
        return TYPE;
    }

    @Override
    public boolean supports(InputSpec spec) {
        return spec != null && TYPE.equals(spec.type());
    }

    @Override
    public void validate(InputSpec spec) {
        WebhookConfig.from(spec.options());
    }

    @Override
    public Map<String, Object> prepareOptionsForSave(
            Map<String, Object> options, boolean isCreate) {
        boolean hasId =
                options.get(WebhookConfig.WEBHOOK_ID_OPTION) != null
                        && !options.get(WebhookConfig.WEBHOOK_ID_OPTION).toString().isBlank();
        if (!isCreate && hasId) {
            return options;
        }
        Map<String, Object> prepared = new LinkedHashMap<>(options);
        prepared.put(WebhookConfig.WEBHOOK_ID_OPTION, WebhookIds.newWebhookId());
        prepared.put(WebhookConfig.SIGNING_SECRET_OPTION, WebhookIds.newSigningSecret());
        return prepared;
    }

    /** A webhook's ingress spool is shared by every policy bound to that source. */
    @Override
    public List<ResolvedInput> resolve(Source source, ResolveContext ctx, String policyOwner)
            throws IOException {
        return resolve(source.toInputSpec(), ctx);
    }

    @Override
    public List<ResolvedInput> resolve(InputSpec spec, ResolveContext ctx) throws IOException {
        WebhookConfig config = WebhookConfig.from(spec.options());
        if (sharedSpool != null) {
            return resolveShared(config.webhookId(), ctx);
        }
        Path dir = spool.dirFor(config.webhookId());
        if (!Files.isDirectory(dir)) {
            ctx.reportPresent(List.of());
            return List.of();
        }
        Path canonicalDir = FolderIdentities.canonicalDir(dir);
        List<Path> present = listFiles(dir);

        ctx.reportPresent(
                present.stream()
                        .map(file -> FolderIdentities.identity(canonicalDir, dir, file))
                        .toList());

        List<ResolvedInput> work = new ArrayList<>();
        for (Path file : present) {
            if (!readinessChecker.isReady(file)) {
                continue;
            }
            String identity = FolderIdentities.identity(canonicalDir, dir, file);
            String gate;
            boolean claimed;
            try {
                gate = FolderIdentities.statGate(file);
                claimed = ctx.claim(identity, gate, null);
            } catch (IOException | UncheckedIOException e) {
                log.debug("Could not read {} for its version: {}", file, e.getMessage());
                continue;
            }
            if (!claimed) {
                continue;
            }
            work.add(
                    ResolvedInput.forFile(
                            PolicyInputs.of(List.of(fileResource(file))),
                            identity,
                            success -> completeConsumed(ctx, identity, file, gate, success)));
        }
        return work;
    }

    /** Same claim and clean-up rules as the local spool; the claim decides which node runs it. */
    private List<ResolvedInput> resolveShared(String webhookId, ResolveContext ctx)
            throws IOException {
        List<Delivery> present = sharedSpool.list(webhookId);
        ctx.reportPresent(present.stream().map(d -> sharedIdentity(webhookId, d)).toList());

        List<ResolvedInput> work = new ArrayList<>();
        for (Delivery delivery : present) {
            if (!readinessChecker.isNameAllowed(delivery.name())) {
                continue;
            }
            String identity = sharedIdentity(webhookId, delivery);
            // A delivery never changes once stored, so its file id is its version.
            if (!ctx.claim(identity, delivery.fileId(), null)) {
                // Already processed, but its removal failed or never ran. A refused claim alone
                // proves nothing: this sweep may have been asked for another file only.
                if (ctx.settledDoneHere(identity) && ctx.allSettledDone(identity)) {
                    removeShared(webhookId, delivery);
                }
                continue;
            }
            work.add(
                    ResolvedInput.forFile(
                            PolicyInputs.of(List.of(new DeliveryResource(sharedSpool, delivery))),
                            identity,
                            success -> {
                                ctx.settle(identity, delivery.fileId(), null, success);
                                if (success && ctx.allSettledDone(identity)) {
                                    removeShared(webhookId, delivery);
                                }
                            }));
        }
        return work;
    }

    private void removeShared(String webhookId, Delivery delivery) {
        try {
            sharedSpool.remove(webhookId, delivery);
        } catch (RuntimeException e) {
            log.warn(
                    "Could not remove consumed webhook delivery {}: {}",
                    delivery.name(),
                    e.getMessage());
        }
    }

    private static String sharedIdentity(String webhookId, Delivery delivery) {
        return "webhook:" + webhookId + "/" + delivery.name();
    }

    @RequiredArgsConstructor
    private static final class DeliveryResource extends AbstractResource {
        private final SharedWebhookSpool spool;
        private final Delivery delivery;

        @Override
        public InputStream getInputStream() throws IOException {
            return spool.open(delivery);
        }

        @Override
        public String getFilename() {
            return WebhookSpool.displayName(delivery.name());
        }

        @Override
        public long contentLength() {
            return delivery.size();
        }

        @Override
        public String getDescription() {
            return "webhook delivery " + delivery.name();
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof DeliveryResource that && delivery.equals(that.delivery);
        }

        @Override
        public int hashCode() {
            return delivery.hashCode();
        }
    }

    private static void completeConsumed(
            ResolveContext ctx, String identity, Path file, String claimGate, boolean success) {
        ctx.settle(identity, claimGate, null, success);
        if (!success) {
            return;
        }
        try {
            if (FolderIdentities.statGate(file).equals(claimGate) && ctx.allSettledDone(identity)) {
                Files.deleteIfExists(file);
            }
        } catch (java.nio.file.NoSuchFileException alreadyGone) {
        } catch (IOException e) {
            log.warn("Could not remove consumed webhook delivery {}: {}", file, e.getMessage());
        }
    }

    private static List<Path> listFiles(Path dir) throws IOException {
        List<Path> files = new ArrayList<>();
        try (Stream<Path> entries = Files.list(dir)) {
            entries.filter(Files::isRegularFile)
                    .filter(file -> !file.getFileName().toString().startsWith("."))
                    .forEach(files::add);
        }
        return files;
    }

    private static Resource fileResource(Path path) {
        String name = WebhookSpool.displayName(path.getFileName().toString());
        return new FileSystemResource(path.toFile()) {
            @Override
            public String getFilename() {
                return name;
            }
        };
    }
}
