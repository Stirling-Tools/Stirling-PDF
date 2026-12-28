package stirling.software.proprietary.policy.engine;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;

import java.util.List;

import org.junit.jupiter.api.Test;

import stirling.software.proprietary.policy.ledger.InProcessProcessedLedger;
import stirling.software.proprietary.policy.ledger.ProcessedLedger;

/** The claim gate, which is where a sweep's scope is decided. */
class PolicySweepTest {

    @Test
    void aTargetedSweepClaimsThatIdentityAndRefusesEveryOther() {
        PolicySweep sweep =
                new PolicySweep(
                        "p1", SweepKind.LIGHT, new InProcessProcessedLedger(), "/in/wanted.pdf");

        assertTrue(sweep.claim("/in/wanted.pdf", "gate-1", () -> null));
        // Refused even though it has no ledger row: a per-file retry must not pick up the
        // folder's other unclaimed files, such as an original a restore just brought back.
        assertFalse(sweep.claim("/in/restored.pdf", "gate-2", () -> null));
    }

    @Test
    void anUntargetedSweepClaimsAnything() {
        PolicySweep sweep =
                new PolicySweep("p1", SweepKind.LIGHT, new InProcessProcessedLedger(), null);

        assertTrue(sweep.claim("/in/a.pdf", "gate-1", () -> null));
        assertTrue(sweep.claim("/in/b.pdf", "gate-2", () -> null));
    }

    @Test
    void onlyAFileTheSweepSawAsDoneIsReadAgain() {
        ProcessedLedger ledger = spy(new InProcessProcessedLedger());
        for (String file : List.of("failed", "done")) {
            ledger.claim("p1", file, "gate", null, null);
            ledger.settle("p1", file, "gate", null, "done".equals(file));
        }
        PolicySweep sweep = new PolicySweep("p1", SweepKind.LIGHT, ledger, null);
        sweep.reportPresent(List.of("failed", "done", "unseen"));
        clearInvocations(ledger);

        assertFalse(sweep.settledDoneHere("failed"));
        assertFalse(sweep.settledDoneHere("unseen"));
        verify(ledger, never()).statesFor(any(), any());
        assertTrue(sweep.settledDoneHere("done"));
    }
}
