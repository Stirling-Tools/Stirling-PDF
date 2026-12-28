package stirling.software.SPDF.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.of;

import java.io.IOException;
import java.net.SocketException;
import java.util.stream.Stream;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.webmvc.error.DefaultErrorAttributes;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.server.observation.ServerRequestObservationContext;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import io.micrometer.common.KeyValue;

import stirling.software.common.util.ExceptionUtils;

class FailureReasonConventionTest {

    static Stream<Arguments> failures() {
        IOException reset = new SocketException("Connection reset");
        IOException locked = ExceptionUtils.createPdfPasswordException(reset);
        return Stream.of(
                of(200, null, "none"),
                of(404, new IllegalStateException("x"), "invalid"),
                of(500, new IOException("Missing root object specification"), "damaged"),
                of(500, new RuntimeException(locked), "locked"),
                of(500, reset, "disconnected"),
                of(500, new DataAccessResourceFailureException("db", reset), "error"));
    }

    @ParameterizedTest
    @MethodSource("failures")
    void tellsUsersFilesFromOurFaults(int status, Exception handled, String reason) {
        var request = new MockHttpServletRequest();
        var response = new MockHttpServletResponse();
        var errors = new DefaultErrorAttributes();
        response.setStatus(status);
        errors.resolveException(request, response, null, handled);

        var context = new ServerRequestObservationContext(request, response);
        assertThat(new FailureReasonConvention(errors).getLowCardinalityKeyValues(context))
                .contains(KeyValue.of("reason", reason));
    }
}
