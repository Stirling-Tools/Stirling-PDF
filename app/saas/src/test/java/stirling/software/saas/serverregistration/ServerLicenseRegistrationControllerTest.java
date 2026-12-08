package stirling.software.saas.serverregistration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.hibernate.validator.messageinterpolation.ParameterMessageInterpolator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.ws.rs.core.Response;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.cluster.RateLimitStore;
import stirling.software.common.cluster.RateLimitStore.RateLimitDecision;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.serverregistration.ServerRegistrationProtocol;
import stirling.software.proprietary.serverregistration.ServerRegistrationProtocol.*;
import stirling.software.saas.test.MockHttpServletRequest;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/**
 * Drives the resource methods the way the REST layer does: JSON binding, {@code @Valid}, then the
 * controller's own exception mappers for invalid bodies and sequence conflicts.
 */
class ServerLicenseRegistrationControllerTest {
    private final KeygenServerLicenseVerifier verifier = mock(KeygenServerLicenseVerifier.class);
    private final ServerLicenseRegistrationStore store = mock(ServerLicenseRegistrationStore.class);
    private final RateLimitStore limits = mock(RateLimitStore.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final Validator validator =
            Validation.byDefaultProvider()
                    .configure()
                    .messageInterpolator(new ParameterMessageInterpolator())
                    .buildValidatorFactory()
                    .getValidator();
    private ServerLicenseRegistrationController controller;

    private record Result(int status, String body) {}

    @BeforeEach
    void setup() {
        when(limits.tryConsume(anyString(), anyLong(), any()))
                .thenReturn(new RateLimitDecision(true, 29, 0));
        controller = new ServerLicenseRegistrationController(verifier, store, limits);
    }

    private Result post(String path, String json) throws Exception {
        MockHttpServletRequest http = new MockHttpServletRequest("POST", path);
        boolean sync = path.endsWith("/sync");
        try {
            Class<?> type = sync ? SyncRequest.class : RegistrationRequest.class;
            Object request = mapper.readValue(json, type);
            Set<ConstraintViolation<Object>> violations = validator.validate(request);
            if (!violations.isEmpty()) {
                throw new ConstraintViolationException(violations);
            }
            Object out =
                    sync
                            ? controller.sync((SyncRequest) request, http)
                            : controller.register((RegistrationRequest) request, http);
            return new Result(200, mapper.writeValueAsString(out));
        } catch (ConstraintViolationException | JacksonException e) {
            return render(controller.invalidRequestMapping(e));
        } catch (ServerLicenseRegistrationStore.SequenceConflictException e) {
            return render(controller.sequenceConflictMapping(e));
        } catch (ResponseStatusException e) {
            return new Result(e.getStatusCode().value(), String.valueOf(e.getReason()));
        }
    }

    private Result render(Response response) {
        Object entity = response.getEntity();
        if (entity instanceof ResponseEntity<?> re) {
            entity = re.getBody();
        }
        return new Result(response.getStatus(), mapper.writeValueAsString(entity));
    }

    @Test
    void featureIsAbsentByDefaultEvenInCloudProfile() {
        for (Class<?> type :
                List.of(
                        ServerLicenseRegistrationController.class,
                        KeygenServerLicenseVerifier.class,
                        ServerLicenseRegistrationStore.class)) {
            ConditionalOnProperty gate = type.getAnnotation(ConditionalOnProperty.class);
            assertThat(gate).as("%s must be gated off by default", type).isNotNull();
            assertThat(gate.name()).containsExactly("stirling.server-registration.enabled");
            assertThat(gate.havingValue()).isEqualTo("true");
            assertThat(gate.matchIfMissing()).isFalse();
        }
    }

    @Test
    void missingCountsAreRejectedBeforeProofValidationOrPersistence() throws Exception {
        RegistrationRequest request = request(new Report(1L, null, "test", 1));
        Result result =
                post(ServerRegistrationProtocol.PATH, mapper.writeValueAsString(request));
        assertThat(result.status()).isEqualTo(400);
        verifyNoInteractions(verifier, store, limits);
    }

    @Test
    void invalidCredentialsCannotAppearInValidationResponsesOrLogs() throws Exception {
        String secret = "invalid-test-secret-that-must-stay-private";
        RegistrationRequest request =
                new RegistrationRequest(
                        UUID.randomUUID(),
                        "test-proof",
                        "machine",
                        secret,
                        new Report(1L, 147L, "test", 1));
        PrintStream out = System.out;
        PrintStream err = System.err;
        ByteArrayOutputStream captured = new ByteArrayOutputStream();
        PrintStream capture = new PrintStream(captured, true, StandardCharsets.UTF_8);
        System.setOut(capture);
        System.setErr(capture);
        Result result;
        Result malformedResult;
        try {
            result = post(ServerRegistrationProtocol.PATH, mapper.writeValueAsString(request));
            String malformed =
                    mapper.writeValueAsString(request)
                            .replace(request.installationId().toString(), secret);
            malformedResult = post(ServerRegistrationProtocol.PATH, malformed);
        } finally {
            System.setOut(out);
            System.setErr(err);
        }
        assertThat(result.status()).isEqualTo(400);
        assertThat(result.body())
                .contains("Invalid registration request")
                .doesNotContain(secret, "test-proof");
        assertThat(malformedResult.status()).isEqualTo(400);
        assertThat(malformedResult.body())
                .contains("Invalid registration request")
                .doesNotContain(secret, "test-proof");
        assertThat(captured.toString(StandardCharsets.UTF_8)).doesNotContain(secret, "test-proof");
        verifyNoInteractions(verifier, store, limits);
    }

    @Test
    void rateLimitStopsKeygenAndRegistrationWrites() throws Exception {
        when(limits.tryConsume(anyString(), anyLong(), any()))
                .thenReturn(new RateLimitDecision(false, 0, 1));
        Result result =
                post(
                        ServerRegistrationProtocol.PATH,
                        mapper.writeValueAsString(request(new Report(1L, 147L, "test", 1))));
        assertThat(result.status()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS.value());
        verifyNoInteractions(verifier, store);
    }

    @Test
    void rejectedLicenseCannotCreateARecord() throws Exception {
        when(verifier.verify(anyString(), anyString()))
                .thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        Result result =
                post(
                        ServerRegistrationProtocol.PATH,
                        mapper.writeValueAsString(request(new Report(1L, 147L, "test", 1))));
        assertThat(result.status()).isEqualTo(401);
        verifyNoInteractions(store);
    }

    @Test
    void syncUsesTrackingCredentialWithoutRepeatingLicenseProof() throws Exception {
        SyncRequest request =
                new SyncRequest(UUID.randomUUID(), "a".repeat(43), new Report(2L, 147L, "test", 1));
        when(store.sync(request))
                .thenReturn(new Receipt(request.registrationId(), 2, PurchaseMapping.RESOLVED));
        Result result =
                post(ServerRegistrationProtocol.PATH + "/sync", mapper.writeValueAsString(request));
        assertThat(result.status()).isEqualTo(200);
        verify(store).sync(request);
        verifyNoInteractions(verifier);
    }

    private RegistrationRequest request(Report report) {
        return new RegistrationRequest(
                UUID.randomUUID(), "test-proof", "machine", "a".repeat(43), report);
    }

    @Test
    void conflictResponseCarriesSequenceWithoutAcknowledgingTheStaleReport() throws Exception {
        var request =
                new SyncRequest(
                        UUID.randomUUID(), "a".repeat(43), new Report(11L, 200L, "test", 1));
        var conflict = new SequenceConflict(request.registrationId(), 100);
        when(store.sync(request))
                .thenThrow(new ServerLicenseRegistrationStore.SequenceConflictException(conflict));
        Result result =
                post(ServerRegistrationProtocol.PATH + "/sync", mapper.writeValueAsString(request));
        assertThat(result.status()).isEqualTo(409);
        assertThat(mapper.readValue(result.body(), SequenceConflict.class)).isEqualTo(conflict);
        assertThat(result.body()).doesNotContain(request.registrationSecret());
        verifyNoInteractions(verifier);
    }
}
