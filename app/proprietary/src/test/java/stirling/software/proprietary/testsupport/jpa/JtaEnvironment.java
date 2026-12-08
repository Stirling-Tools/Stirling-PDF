package stirling.software.proprietary.testsupport.jpa;

import java.nio.file.Files;
import java.nio.file.Path;

import com.arjuna.ats.arjuna.common.arjPropertyManager;
import com.arjuna.ats.internal.jta.transaction.arjunacore.TransactionSynchronizationRegistryImple;

import io.quarkus.arc.Arc;

import jakarta.transaction.TransactionManager;
import jakarta.transaction.TransactionSynchronizationRegistry;

/** Standalone Narayana plus a minimal ArC container exposing it, as Quarkus does at runtime. */
public final class JtaEnvironment {

    private static TransactionSynchronizationRegistry tsr;
    private static boolean started;

    private JtaEnvironment() {}

    public static synchronized void start() {
        if (started) {
            return;
        }
        try {
            Path store = Files.createTempDirectory("narayana-test-store");
            arjPropertyManager.getObjectStoreEnvironmentBean().setObjectStoreDir(store.toString());
            arjPropertyManager.getCoreEnvironmentBean().setNodeIdentifier("jpa-test");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        tsr = new TransactionSynchronizationRegistryImple();
        started = true;
    }

    /** Boots the ArC container for one test class; {@link #stopArc} keeps other tests CDI-free. */
    public static synchronized void startArc() {
        start();
        if (Arc.container() == null) {
            Arc.initialize();
        }
    }

    public static synchronized void stopArc() {
        if (Arc.container() != null) {
            Arc.shutdown();
        }
    }

    public static TransactionManager tm() {
        return com.arjuna.ats.jta.TransactionManager.transactionManager();
    }

    public static TransactionSynchronizationRegistry tsr() {
        start();
        return tsr;
    }
}
