package stirling.software.proprietary.testsupport.forkc;

import stirling.software.proprietary.data.TransactionSynchronization;
import stirling.software.proprietary.data.TransactionSynchronizationManager;

/** Fires manually registered synchronizations (Spring's TransactionSynchronizationUtils). */
public final class TxSync {

    private TxSync() {}

    public static void triggerAfterCommit() {
        for (TransactionSynchronization s :
                TransactionSynchronizationManager.getSynchronizations()) {
            s.afterCommit();
        }
    }

    public static void triggerAfterCompletion(int status) {
        for (TransactionSynchronization s :
                TransactionSynchronizationManager.getSynchronizations()) {
            s.afterCompletion(status);
        }
    }
}
