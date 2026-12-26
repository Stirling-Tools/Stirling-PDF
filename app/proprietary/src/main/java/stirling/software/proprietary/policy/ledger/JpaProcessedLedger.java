package stirling.software.proprietary.policy.ledger;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import java.util.stream.Stream;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.cluster.ClusterBackplane;

/**
 * Durable {@link ProcessedLedger}; the runtime bean. A fresh claim is a flushed insert so a
 * concurrent winner surfaces as a constraint violation; every other transition is a conditional
 * update that re-checks the observed state, so a lost race reports 0 rows and the caller skips.
 * Runs live in memory, so on a single node every PROCESSING row is stale after a restart. In a
 * cluster each node renews its own claims, and only claims nobody renews are recovered. A claim's
 * last stamp identifies it, so a node that lost its claim can neither renew nor settle the next.
 */
@Slf4j
@Service
public class JpaProcessedLedger implements ProcessedLedger {

    private static final int STAMP_CHUNK = 500;

    private static final long RENEW_MS = 60_000;
    static final long ABANDONED_AFTER_MS = 5 * RENEW_MS;

    private final ProcessedFileRepository repository;
    private final Supplier<Long> nowMillis;

    @Autowired(required = false)
    private ClusterBackplane clusterBackplane;

    private record ClaimKey(String policyId, String identityHash) {}

    // This node's running claims and the stamp each last wrote, plus any a failed renewal may have
    // written. Kept only in a cluster.
    private final Map<ClaimKey, List<Long>> ownClaims = new ConcurrentHashMap<>();

    // Files being claimed on this node right now
    private final Set<ClaimKey> claiming = ConcurrentHashMap.newKeySet();

    // Cancelled runs being settled, by the stamps their claim had
    private final Map<ClaimKey, List<Long>> cancelling = new ConcurrentHashMap<>();

    @Autowired
    public JpaProcessedLedger(ProcessedFileRepository repository) {
        this(repository, System::currentTimeMillis);
    }

    // Clock seam so tests can pin "now"; the runtime bean uses the wall clock above.
    JpaProcessedLedger(ProcessedFileRepository repository, Supplier<Long> nowMillis) {
        this.repository = repository;
        this.nowMillis = nowMillis;
    }

    @Override
    public Map<String, ClaimState> statesFor(String policyId, Collection<String> identities) {
        if (identities.isEmpty()) {
            return Map.of();
        }
        Map<String, String> identityByHash = new HashMap<>();
        for (String identity : identities) {
            identityByHash.put(IdentityHasher.identityHash(identity), identity);
        }
        Map<String, ClaimState> states = new HashMap<>();
        List<String> hashes = List.copyOf(identityByHash.keySet());
        for (int from = 0; from < hashes.size(); from += STAMP_CHUNK) {
            List<ProcessedFileEntity> rows =
                    repository.findByPolicyIdAndIdentityHashIn(
                            policyId,
                            hashes.subList(from, Math.min(from + STAMP_CHUNK, hashes.size())));
            for (ProcessedFileEntity row : rows) {
                states.put(
                        identityByHash.get(row.getIdentityHash()),
                        new ClaimState(row.getStatus(), row.getSignature(), row.getContentHash()));
            }
        }
        return states;
    }

    @Override
    public boolean claim(
            String policyId,
            String identity,
            String gate,
            Supplier<String> contentHash,
            ClaimState observed) {
        return claimHere(
                policyId,
                identity,
                () -> needsContentHash(gate, contentHash, observed) ? contentHash.get() : null,
                (hash, now) -> tryClaim(policyId, identity, gate, hash, observed, now));
    }

    private static boolean needsContentHash(
            String gate, Supplier<String> contentHash, ClaimState observed) {
        return contentHash != null
                && (observed == null
                        || (observed.status() != ProcessedFileStatus.PROCESSING
                                && !gate.equals(observed.gate())));
    }

    private boolean tryClaim(
            String policyId,
            String identity,
            String gate,
            String hash,
            ClaimState observed,
            long now) {
        String identityHash = IdentityHasher.identityHash(identity);
        if (observed == null) {
            try {
                repository.saveAndFlush(
                        new ProcessedFileEntity(
                                policyId,
                                identityHash,
                                identity,
                                gate,
                                hash,
                                ProcessedFileStatus.PROCESSING,
                                now));
                return true;
            } catch (DataIntegrityViolationException concurrentClaim) {
                return false;
            }
        }
        if (observed.status() == ProcessedFileStatus.PROCESSING) {
            return false;
        }
        if (gate.equals(observed.gate())) {
            if (observed.status() == ProcessedFileStatus.INTERRUPTED) {
                return repository.retryInterruptedAtGate(
                                policyId, identityHash, gate, MAX_ATTEMPTS, now)
                        > 0;
            }
            return false;
        }
        if (hash == null) {
            return repository.reclaimAtNewGate(policyId, identityHash, gate, now) > 0;
        }
        if (hash.equals(observed.contentHash())) {
            if (observed.status() == ProcessedFileStatus.INTERRUPTED) {
                return repository.retryInterruptedSameContent(
                                policyId, identityHash, gate, hash, MAX_ATTEMPTS, now)
                        > 0;
            }
            repository.refreshGate(policyId, identityHash, gate, hash, now);
            return false;
        }
        return repository.reclaimAtNewContent(policyId, identityHash, gate, hash, now) > 0;
    }

    @Override
    public boolean reclaimFailed(String policyId, String identity, String gate) {
        String identityHash = IdentityHasher.identityHash(identity);
        return claimHere(
                policyId,
                identity,
                () -> null,
                (hash, now) -> repository.retryErrorAtGate(policyId, identityHash, gate, now) > 0);
    }

    @Override
    public void settleCancelled(String policyId, String identity, Runnable settle) {
        ClaimKey claim = new ClaimKey(policyId, IdentityHasher.identityHash(identity));
        List<Long> stamps = ownClaims.get(claim);
        if (stamps == null) {
            ProcessedLedger.super.settleCancelled(policyId, identity, settle);
            return;
        }
        cancelling.put(claim, stamps);
        try {
            settle.run();
        } finally {
            cancelling.remove(claim, stamps);
        }
    }

    /** In the caller's transaction this also locks the row, so nobody can take over before it. */
    @Override
    public boolean confirmClaim(String policyId, String identity) {
        AtomicBoolean held = new AtomicBoolean(true);
        ownClaims.computeIfPresent(
                new ClaimKey(policyId, IdentityHasher.identityHash(identity)),
                (key, stamps) -> {
                    long now = nowMillis.get();
                    if (repository.renewClaim(policyId, key.identityHash(), stamps, now) > 0) {
                        // A rollback brings the old stamp back, so either can be ours
                        return Stream.concat(stamps.stream(), Stream.of(now)).toList();
                    }
                    // With no row, a claim nobody could have taken over had its history cleared
                    held.set(
                            !lapsed(stamps, now)
                                    && repository
                                            .findByPolicyIdAndIdentityHashIn(
                                                    policyId, List.of(key.identityHash()))
                                            .isEmpty());
                    return stamps;
                });
        return held.get();
    }

    @Override
    public boolean forgetFailure(String policyId, String identity) {
        return repository.deleteFailure(policyId, IdentityHasher.identityHash(identity)) > 0;
    }

    @Override
    public boolean forget(String policyId, String identity) {
        return repository.deleteSettled(policyId, IdentityHasher.identityHash(identity)) > 0;
    }

    @Override
    public boolean anyInFlight(String policyId) {
        return repository.existsByPolicyIdAndStatus(policyId, ProcessedFileStatus.PROCESSING);
    }

    @Override
    public void settle(
            String policyId,
            String identity,
            String finalGate,
            String finalContentHash,
            boolean success) {
        ProcessedFileStatus status = success ? ProcessedFileStatus.DONE : ProcessedFileStatus.ERROR;
        String identityHash = IdentityHasher.identityHash(identity);
        ClaimKey claim = new ClaimKey(policyId, identityHash);
        List<Long> stamps = ownClaims.remove(claim);
        if (stamps == null) {
            upsertSettled(policyId, identity, finalGate, finalContentHash, status);
            return;
        }
        // Cleared before the delete, which lets a next run claim the file
        if (cancelling.remove(claim) != null) {
            repository.deleteCancelled(policyId, identityHash, stamps);
            return;
        }
        long now = nowMillis.get();
        if (repository.settleClaim(
                                policyId,
                                identityHash,
                                finalGate,
                                finalContentHash,
                                status,
                                stamps,
                                now)
                        == 0
                && !insertSettled(
                        policyId,
                        identity,
                        finalGate,
                        finalContentHash,
                        // A later run may have been cancelled, so keep the file to process again
                        lapsed(stamps, now) ? ProcessedFileStatus.INTERRUPTED : status,
                        now)) {
            log.warn("Claim on {} was taken over by another node; its result stands", identity);
        }
    }

    @Override
    public void recordOutput(String policyId, String identity, String gate, String contentHash) {
        upsertSettled(policyId, identity, gate, contentHash, ProcessedFileStatus.DONE);
    }

    @Override
    public void forgetOutput(String policyId, String identity, String gate) {
        repository.deleteDoneAt(policyId, IdentityHasher.identityHash(identity), gate);
    }

    /**
     * Settle-or-insert: the row may have been presence-cleaned mid-run, and an output row may be
     * brand new.
     */
    private void upsertSettled(
            String policyId,
            String identity,
            String gate,
            String contentHash,
            ProcessedFileStatus status) {
        String identityHash = IdentityHasher.identityHash(identity);
        long now = nowMillis.get();
        if (repository.settle(policyId, identityHash, gate, contentHash, status, now) > 0) {
            return;
        }
        if (!insertSettled(policyId, identity, gate, contentHash, status, now)) {
            repository.settle(policyId, identityHash, gate, contentHash, status, now);
        }
    }

    /** False, changing nothing, when there is a row already. */
    private boolean insertSettled(
            String policyId,
            String identity,
            String gate,
            String contentHash,
            ProcessedFileStatus status,
            long now) {
        try {
            repository.saveAndFlush(
                    new ProcessedFileEntity(
                            policyId,
                            IdentityHasher.identityHash(identity),
                            identity,
                            gate,
                            contentHash,
                            status,
                            now));
            return true;
        } catch (DataIntegrityViolationException exists) {
            return false;
        }
    }

    @Override
    public boolean allSettledDone(String identity) {
        return !repository.existsByIdentityHashAndStatusNot(
                IdentityHasher.identityHash(identity), ProcessedFileStatus.DONE);
    }

    @Override
    public void markSeen(String policyId, Collection<String> identities) {
        if (identities.isEmpty()) {
            return;
        }
        List<String> hashes = identities.stream().map(IdentityHasher::identityHash).toList();
        long now = nowMillis.get();
        for (int from = 0; from < hashes.size(); from += STAMP_CHUNK) {
            repository.stampSeen(
                    policyId,
                    hashes.subList(from, Math.min(from + STAMP_CHUNK, hashes.size())),
                    now);
        }
    }

    @Override
    public int deleteUnseen(String policyId, long seenSinceMillis) {
        return repository.deleteUnseen(policyId, seenSinceMillis);
    }

    @Override
    public void clearPolicy(String policyId) {
        repository.deleteByPolicy(policyId);
    }

    @Override
    @EventListener(ApplicationReadyEvent.class)
    public void recoverInterrupted() {
        long now = nowMillis.get();
        int recovered =
                isClustered()
                        ? repository.markAbandonedInterrupted(now - ABANDONED_AFTER_MS, now)
                        : repository.markAllProcessingInterrupted(now);
        if (recovered > 0) {
            log.info("Recovered {} policy input file(s) interrupted by shutdown", recovered);
        }
    }

    /** Also recovers a dead node's claims. Fixed rate: fixed-delay jobs all share one thread. */
    @Scheduled(fixedRate = RENEW_MS)
    void renewClaims() {
        if (!isClustered()) {
            return;
        }
        ownClaims.keySet().forEach(this::renewClaim);
        recoverInterrupted();
    }

    /** Atomic with settle, which removes the entry and so must see the latest stamps. */
    private void renewClaim(ClaimKey claim) {
        ownClaims.computeIfPresent(
                claim,
                (key, stamps) -> {
                    long now = nowMillis.get();
                    try {
                        return repository.renewClaim(
                                                key.policyId(), key.identityHash(), stamps, now)
                                        > 0
                                ? List.of(now)
                                : stamps;
                    } catch (RuntimeException e) {
                        log.warn(
                                "Could not renew a claim of policy {}: {}",
                                key.policyId(),
                                e.getMessage());
                        // It may have been saved before the error, so either stamp can be ours
                        return Stream.concat(stamps.stream(), Stream.of(now)).toList();
                    }
                });
    }

    /** Whether another node could have taken the claim over, allowing for clocks a minute apart. */
    private static boolean lapsed(List<Long> stamps, long now) {
        return now - stamps.getFirst() > ABANDONED_AFTER_MS - RENEW_MS;
    }

    private boolean isClustered() {
        return clusterBackplane != null && !clusterBackplane.shouldRunLocalCleanup();
    }

    private interface Claim {
        boolean attempt(String hash, long now);
    }

    /** One claim of a file at a time, and none while a run of it that lost its claim goes on. */
    private boolean claimHere(
            String policyId, String identity, Supplier<String> readHash, Claim claim) {
        if (!isClustered()) {
            return claim.attempt(readHash.get(), nowMillis.get());
        }
        ClaimKey key = new ClaimKey(policyId, IdentityHasher.identityHash(identity));
        if (!claiming.add(key)) {
            return false;
        }
        try {
            if (ownClaims.containsKey(key) || cancelling.containsKey(key)) {
                return false;
            }
            // Read the file first: a slow read must not use up the time the claim is good for
            String hash = readHash.get();
            long now = nowMillis.get();
            if (!claim.attempt(hash, now)) {
                return false;
            }
            ownClaims.put(key, List.of(now));
            return true;
        } finally {
            claiming.remove(key);
        }
    }
}
