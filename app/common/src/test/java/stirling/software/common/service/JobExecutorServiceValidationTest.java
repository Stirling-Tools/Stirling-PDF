package stirling.software.common.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.Set;
import java.util.function.Supplier;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.error.MethodArgumentNotValidException;

@ExtendWith(MockitoExtension.class)
class JobExecutorServiceValidationTest {

    @Mock private TaskManager taskManager;
    @Mock private FileStorage fileStorage;
    @Mock private HttpServletRequest request;
    @Mock private ResourceMonitor resourceMonitor;
    @Mock private JobQueue jobQueue;

    private JobExecutorService service;

    @BeforeEach
    void setUp() {
        service =
                new JobExecutorService(
                        taskManager,
                        fileStorage,
                        request,
                        resourceMonitor,
                        jobQueue,
                        30000L,
                        "30m");
    }

    @Test
    void syncConstraintViolationIsRethrownUnwrapped() {
        ConstraintViolationException violation =
                new ConstraintViolationException("request.valid: bad", Set.of());
        Supplier<Object> work =
                () -> {
                    throw violation;
                };

        assertSame(violation, assertThrows(ConstraintViolationException.class, () -> run(work)));
    }

    @Test
    void syncConstraintViolationNestedInWrapperIsUnwrapped() {
        ConstraintViolationException violation =
                new ConstraintViolationException("request.valid: bad", Set.of());
        Supplier<Object> work =
                () -> {
                    throw new RuntimeException(new RuntimeException(violation));
                };

        assertSame(violation, assertThrows(ConstraintViolationException.class, () -> run(work)));
    }

    @Test
    void syncMethodArgumentNotValidIsRethrown() {
        MethodArgumentNotValidException invalid = new MethodArgumentNotValidException(List.of());
        Supplier<Object> work =
                () -> {
                    throw invalid;
                };

        assertSame(invalid, assertThrows(MethodArgumentNotValidException.class, () -> run(work)));
    }

    @Test
    void otherSyncFailuresStillBecomeJobFailed() {
        Supplier<Object> work =
                () -> {
                    throw new IllegalStateException("boom");
                };

        ResponseEntity<?> response = run(work);

        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode());
    }

    private ResponseEntity<?> run(Supplier<Object> work) {
        return service.runJobGeneric(false, work);
    }
}
