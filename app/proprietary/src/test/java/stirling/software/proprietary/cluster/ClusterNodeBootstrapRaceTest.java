package stirling.software.proprietary.cluster;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.cluster.ClusterNode;
import stirling.software.common.cluster.InstanceRegistry;
import stirling.software.common.cluster.inprocess.InProcessInstanceRegistry;
import stirling.software.common.model.ApplicationProperties;

class ClusterNodeBootstrapRaceTest {

    @Test
    @DisplayName("stop waits for an in-flight heartbeat and leaves the node deregistered")
    void stopDoesNotRaceWithInFlightHeartbeat() throws Exception {
        BlockingRegistry registry = new BlockingRegistry();
        ApplicationProperties props = new ApplicationProperties();
        props.getCluster().setEnabled(true);
        props.getCluster().getNode().setId("node-race");
        props.getCluster().getNode().setRole("worker");
        props.getCluster().getNode().setHeartbeatIntervalMs(10_000L);
        ClusterNodeBootstrap bootstrap = new ClusterNodeBootstrap(props, registry);
        ReflectionTestUtils.setField(bootstrap, "serverPort", 8080);

        bootstrap.start();
        bootstrap.registerOnStartup();
        assertThat(registry.delegate.lookup("node-race")).isPresent();

        Thread heartbeat = Thread.ofVirtual().start(bootstrap::heartbeat);
        assertThat(registry.secondRegisterEntered.await(5, TimeUnit.SECONDS)).isTrue();
        Thread stop = Thread.ofVirtual().start(bootstrap::stop);
        awaitStoppedOrBlocked(stop);
        registry.releaseSecondRegister.countDown();
        heartbeat.join(5000);
        stop.join(5000);

        assertThat(registry.events).last().isEqualTo("deregister");
        assertThat(registry.delegate.lookup("node-race")).isEmpty();
    }

    private static void awaitStoppedOrBlocked(Thread stop) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            Thread.State state = stop.getState();
            if (!stop.isAlive()
                    || state == Thread.State.WAITING
                    || state == Thread.State.TIMED_WAITING
                    || state == Thread.State.BLOCKED) {
                return;
            }
            Thread.onSpinWait();
        }
    }

    private static final class BlockingRegistry implements InstanceRegistry {
        private final InProcessInstanceRegistry delegate = new InProcessInstanceRegistry();
        private final CountDownLatch secondRegisterEntered = new CountDownLatch(1);
        private final CountDownLatch releaseSecondRegister = new CountDownLatch(1);
        private final AtomicInteger registers = new AtomicInteger();
        private final List<String> events =
                java.util.Collections.synchronizedList(new ArrayList<>());

        @Override
        public void register(ClusterNode node, Duration heartbeatTtl) {
            events.add("register-start");
            if (registers.incrementAndGet() == 2) {
                secondRegisterEntered.countDown();
                try {
                    releaseSecondRegister.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            delegate.register(node, heartbeatTtl);
            events.add("register-end");
        }

        @Override
        public Optional<ClusterNode> lookup(String nodeId) {
            return delegate.lookup(nodeId);
        }

        @Override
        public Collection<ClusterNode> activeNodes() {
            return delegate.activeNodes();
        }

        @Override
        public void deregister(String nodeId) {
            events.add("deregister");
            delegate.deregister(nodeId);
        }
    }
}
