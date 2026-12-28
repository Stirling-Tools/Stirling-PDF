package stirling.software.proprietary.policy.ledger;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import lombok.extern.slf4j.Slf4j;

/**
 * Durable {@link ProcessedLedger}; the runtime bean. A fresh claim is a flushed insert so a
 * concurrent winner surfaces as a constraint violation; every other transition is a conditional
 * update that re-checks the observed state, so a lost race reports 0 rows and the caller skips.
 * Runs live in memory, so on a single node every PROCESSING row is stale after a restart. In a
 * cluster each node renews its own claims, and only claims nobody renews are recovered.
 */
@Slf4j
@Service
public class JpaProcessedLedger implements ProcessedLedger {

    private static final int STAMP_CHUNK = 500;
    private static final long RENEW_MS = 60_000;
    static final long ABANDONED_AFTER_MS = 5 * RENEW_MS;

    private final ProcessedFileRepository repository;
    private final boolean clusterEnabled;
    private final Supplier<Long> nowMillis;
    private final Set<ClaimKey> ownClaims = ConcurrentHashMap.newKeySet();
    private boolean databaseDown;

    private record ClaimKey(String policyId, String identityHash) {}

    @Autowired
    public JpaProcessedLedger(
            ProcessedFileRepository repository,
            @Value("${cluster.enabled:false}") boolean clusterEnabled) {
        this(repository, clusterEnabled, System::currentTimeMillis);
    }

    // Clock seam so tests can pin "now"; the runtime bean uses the wall clock above.
    JpaProcessedLedger(
            ProcessedFileRepository repository, boolean clusterEnabled, Supplier<Long> nowMillis) {
        this.repository = repository;
        this.clusterEnabled = clusterEnabled;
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
        return track(policyId, identity, tryClaim(policyId, identity, gate, contentHash, observed));
    }

    private boolean track(String policyId, String identity, boolean claimed) {
        if (claimed && clusterEnabled) {
            ownClaims.add(new ClaimKey(policyId, IdentityHasher.identityHash(identity)));
        }
        return claimed;
    }

    private boolean tryClaim(
            String policyId,
            String identity,
            String gate,
            Supplier<String> contentHash,
            ClaimState observed) {
        String identityHash = IdentityHasher.identityHash(identity);
        long now = nowMillis.get();
        if (observed == null) {
            try {
                repository.saveAndFlush(
                        new ProcessedFileEntity(
                                policyId,
                                identityHash,
                                identity,
                                gate,
                                contentHash == null ? null : contentHash.get(),
                                ProcessedFileStatus.PROCESSING,
                                nowMillis.get()));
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
        if (contentHash == null) {
            return repository.reclaimAtNewGate(policyId, identityHash, gate, now) > 0;
        }
        String hash = contentHash.get();
        now = nowMillis.get(); // Hashing can take longer than an unrenewed claim lasts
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
        int reclaimed =
                repository.retryErrorAtGate(
                        policyId, IdentityHasher.identityHash(identity), gate, nowMillis.get());
        return track(policyId, identity, reclaimed > 0);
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
        ownClaims.remove(new ClaimKey(policyId, IdentityHasher.identityHash(identity)));
        upsertSettled(
                policyId,
                identity,
                finalGate,
                finalContentHash,
                success ? ProcessedFileStatus.DONE : ProcessedFileStatus.ERROR);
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
        try {
            ProcessedFileEntity row =
                    new ProcessedFileEntity(
                            policyId, identityHash, identity, gate, contentHash, status, now);
            repository.saveAndFlush(row);
        } catch (DataIntegrityViolationException concurrentInsert) {
            repository.settle(policyId, identityHash, gate, contentHash, status, now);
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
        recover(nowMillis.get() - ABANDONED_AFTER_MS);
    }

    private void recover(long cutoff) {
        long now = nowMillis.get();
        int recovered =
                clusterEnabled
                        ? repository.markAbandonedInterrupted(cutoff, now)
                        : repository.markAllProcessingInterrupted(now);
        if (recovered > 0) {
            log.info("Recovered {} policy input file(s) interrupted by shutdown", recovered);
        }
    }

    /** Also recovers the claims of a node that died. */
    @Scheduled(fixedRate = RENEW_MS)
    void renewClaims() {
        if (!clusterEnabled) {
            return;
        }
        boolean wasDown = databaseDown;
        databaseDown = true;
        for (ClaimKey claim : ownClaims) {
            try {
                repository.renewClaim(claim.policyId(), claim.identityHash(), nowMillis.get());
            } catch (RuntimeException e) {
                log.warn("Could not renew a claim of policy {}", claim.policyId(), e);
            }
        }
        // Nobody could renew during an outage, so the others get a round to do it first
        recover(wasDown ? 0 : nowMillis.get() - ABANDONED_AFTER_MS);
        databaseDown = false;
    }
}
