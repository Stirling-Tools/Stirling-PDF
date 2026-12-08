package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDateTime;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class StartupApplicationListenerTest {

    @Test
    @DisplayName("onStart records a startup time")
    void recordsStartTime() {
        StartupApplicationListener listener = new StartupApplicationListener();
        LocalDateTime before = LocalDateTime.now().minusSeconds(1);

        listener.onStart(null);

        assertThat(StartupApplicationListener.startTime).isNotNull();
        assertThat(StartupApplicationListener.startTime).isAfterOrEqualTo(before);
    }
}
