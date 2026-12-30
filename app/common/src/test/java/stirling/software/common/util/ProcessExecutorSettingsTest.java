package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import java.util.concurrent.Semaphore;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.ProcessExecutor.Processes;

class ProcessExecutorSettingsTest {

    private Map<Processes, ProcessExecutor> instances;
    private ProcessExecutor previous;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void forgetExecutor() {
        instances =
                (Map<Processes, ProcessExecutor>)
                        ReflectionTestUtils.getField(ProcessExecutor.class, "instances");
        previous = instances.remove(Processes.OCR_MY_PDF);
    }

    @AfterEach
    void restoreExecutor() {
        instances.remove(Processes.OCR_MY_PDF);
        if (previous != null) {
            instances.put(Processes.OCR_MY_PDF, previous);
        }
    }

    @Test
    void usesTheConfiguredLimits() {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getProcessExecutor().getSessionLimit().setOcrMyPdfSessionLimit(5);
        properties.getProcessExecutor().getTimeoutMinutes().setOcrMyPdfTimeoutMinutes(7);

        assertLimits(executorWith(properties), 5, 7);
    }

    @Test
    void usesTheDefaultsWithoutSettings() {
        assertLimits(executorWith(null), 2, 30);
    }

    private static ProcessExecutor executorWith(ApplicationProperties properties) {
        try (MockedStatic<ApplicationContextProvider> context =
                Mockito.mockStatic(ApplicationContextProvider.class)) {
            context.when(() -> ApplicationContextProvider.getBean(ApplicationProperties.class))
                    .thenReturn(properties);
            return ProcessExecutor.getInstance(Processes.OCR_MY_PDF);
        }
    }

    private static void assertLimits(ProcessExecutor executor, int sessions, long minutes) {
        Semaphore semaphore = (Semaphore) ReflectionTestUtils.getField(executor, "semaphore");
        assertThat(semaphore.availablePermits()).isEqualTo(sessions);
        assertThat(ReflectionTestUtils.getField(executor, "timeoutDuration")).isEqualTo(minutes);
    }
}
