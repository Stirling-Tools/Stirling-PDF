package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.IOException;
import java.net.SocketException;
import java.sql.SQLException;
import java.util.concurrent.TimeoutException;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.server.ResponseStatusException;

class FailureReasonTest {

    /** Named like Jetty's, thrown when an upload stops halfway. */
    private static class HttpEofException extends IOException {}

    static Stream<Arguments> failures() {
        IOException reset = new SocketException("Connection reset");
        return Stream.of(
                Arguments.of(
                        ExceptionUtils.createPdfCorruptedException("x", new IOException("x")),
                        "DAMAGED"),
                Arguments.of(
                        ExceptionUtils.createPdfPasswordException(new IOException("x")), "LOCKED"),
                Arguments.of(
                        ExceptionUtils.createPdfEncryptionException(new IOException("x")),
                        "LOCKED"),
                Arguments.of(ExceptionUtils.createCbrInvalidFormatException("x"), "WRONG_TYPE"),
                Arguments.of(new IOException("Missing root object specification"), "DAMAGED"),
                Arguments.of(
                        new RuntimeException(
                                ExceptionUtils.createPdfPasswordException(new IOException("x"))),
                        "LOCKED"),
                Arguments.of(new IllegalArgumentException("angle"), "INVALID"),
                Arguments.of(new TimeoutException("slow"), "TIMEOUT"),
                Arguments.of(new ResponseStatusException(HttpStatus.NOT_FOUND), "NOT_FOUND"),
                Arguments.of(new RuntimeException(new IOException("Broken pipe")), "DISCONNECTED"),
                Arguments.of(reset, "DISCONNECTED"),
                Arguments.of(new IllegalStateException(new HttpEofException()), "DISCONNECTED"),
                // The database hung up on us, not the user
                Arguments.of(new RuntimeException(new SQLException("I/O error", reset)), "ERROR"),
                Arguments.of(new ResourceAccessException("down", reset), "ERROR"),
                Arguments.of(new IOException("No space left on device"), "ERROR"),
                Arguments.of(new NullPointerException(), "ERROR"));
    }

    @ParameterizedTest
    @MethodSource("failures")
    void tellsUsersFilesFromOurFaults(Throwable failure, FailureReason expected) {
        assertEquals(expected, FailureReason.of(failure));
    }

    @ParameterizedTest
    @CsvSource({
        "200, NONE",
        "302, NONE",
        "400, INVALID",
        "401, ACCESS",
        "402, CREDITS",
        "404, NOT_FOUND",
        "413, TOO_BIG",
        "415, WRONG_TYPE",
        "422, INVALID",
        "429, RATE_LIMITED",
        "500, ERROR",
        "503, UNAVAILABLE",
        "504, TIMEOUT"
    })
    void readsTheStatusWhenThereIsNoException(int status, FailureReason expected) {
        assertEquals(expected, FailureReason.ofStatus(status));
    }

    @Test
    void survivesCyclicCauses() {
        Exception a = new Exception("a");
        Exception b = new Exception("b", a);
        a.initCause(b);
        assertEquals(FailureReason.ERROR, FailureReason.of(a));
    }
}
