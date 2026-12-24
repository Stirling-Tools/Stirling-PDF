package stirling.software.proprietary.serverregistration;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Set;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

import stirling.software.proprietary.accountlink.AccountLinkProperties;

import tools.jackson.databind.ObjectMapper;

/**
 * Bounded, nonredirecting transport. Neither license proofs nor upstream bodies enter exceptions.
 *
 * <p>An unsafe cloud address fails each send rather than construction: reporting is always on, and
 * a bad address must not stop the server from starting.
 */
@Service
@Profile("!saas")
public class ServerRegistrationClient {
    private final URI base;
    private final Duration timeout;
    private final ObjectMapper mapper;
    private final HttpClient http;
    private final Clock clock;

    @Autowired
    public ServerRegistrationClient(AccountLinkProperties properties, ObjectMapper mapper) {
        this(
                properties,
                mapper,
                HttpClient.newBuilder()
                        .connectTimeout(Duration.ofSeconds(properties.getRequestTimeoutSeconds()))
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .build());
    }

    ServerRegistrationClient(
            AccountLinkProperties properties, ObjectMapper mapper, HttpClient http) {
        this(properties, mapper, http, Clock.systemUTC());
    }

    ServerRegistrationClient(
            AccountLinkProperties properties, ObjectMapper mapper, HttpClient http, Clock clock) {
        this.base = safeBase(properties.getSaasBaseUrl());
        this.timeout = Duration.ofSeconds(properties.getRequestTimeoutSeconds());
        this.mapper = mapper;
        this.http = http;
        this.clock = clock;
    }

    private static URI safeBase(String configured) {
        URI uri;
        try {
            uri = URI.create(configured.replaceAll("/+$", ""));
        } catch (RuntimeException e) {
            return null;
        }
        boolean loopback =
                uri.getHost() != null
                        && Set.of("localhost", "127.0.0.1", "[::1]").contains(uri.getHost());
        if (uri.getHost() == null
                || (!"https".equals(uri.getScheme())
                        && !("http".equals(uri.getScheme()) && loopback))
                || uri.getRawUserInfo() != null
                || uri.getRawQuery() != null
                || uri.getRawFragment() != null) {
            return null;
        }
        return uri;
    }

    /** Bootstraps with a license proof; retry with the same persisted secret after a lost reply. */
    public ServerRegistrationProtocol.Receipt register(
            ServerRegistrationProtocol.RegistrationRequest request) throws IOException {
        return send(ServerRegistrationProtocol.PATH, request);
    }

    /** Reports with the tracking credential only; does not request or cache any entitlement. */
    public ServerRegistrationProtocol.Receipt sync(ServerRegistrationProtocol.SyncRequest request)
            throws IOException {
        return send(ServerRegistrationProtocol.PATH + "/sync", request);
    }

    /** Authenticated conflict data is for sequence recovery only, never an acknowledgement. */
    public static final class SequenceConflictException extends IOException {
        private final ServerRegistrationProtocol.SequenceConflict conflict;

        public SequenceConflictException(ServerRegistrationProtocol.SequenceConflict conflict) {
            super("Report sequence already superseded");
            this.conflict = conflict;
        }

        public ServerRegistrationProtocol.SequenceConflict conflict() {
            return conflict;
        }
    }

    /** Carries only the HTTP status and optional retry deadline, never the upstream body. */
    public static final class HttpFailureException extends IOException {
        private final int status;
        private final Instant retryNotBefore;

        public HttpFailureException(int status, Instant retryNotBefore) {
            super("Registration returned HTTP " + status);
            this.status = status;
            this.retryNotBefore = retryNotBefore;
        }

        public int status() {
            return status;
        }

        public Instant retryNotBefore() {
            return retryNotBefore;
        }
    }

    /** The configured cloud address could expose the license proof, so nothing was sent. */
    public static final class UnsafeTransportException extends IOException {
        public UnsafeTransportException() {
            super("Registration requires HTTPS, except loopback development");
        }
    }

    /** Identifies an unusable receipt without retaining credential-bearing parse errors. */
    public static final class InvalidResponseException extends IOException {
        public InvalidResponseException() {
            super("Invalid registration response");
        }
    }

    private ServerRegistrationProtocol.Receipt send(String path, Object payload)
            throws IOException {
        if (base == null) throw new UnsafeTransportException();
        HttpRequest request =
                HttpRequest.newBuilder(URI.create(base.toString() + path))
                        .timeout(timeout)
                        .header("Content-Type", "application/json")
                        .header("Accept", "application/json")
                        .POST(
                                HttpRequest.BodyPublishers.ofString(
                                        mapper.writeValueAsString(payload)))
                        .build();
        try {
            HttpResponse<String> response = RegistrationHttpTransport.send(http, request, timeout);
            if (response.statusCode() == 409) {
                ServerRegistrationProtocol.SequenceConflict conflict;
                try {
                    conflict =
                            mapper.readValue(
                                    response.body(),
                                    ServerRegistrationProtocol.SequenceConflict.class);
                } catch (RuntimeException e) {
                    throw new InvalidResponseException();
                }
                if (conflict == null
                        || conflict.registrationId() == null
                        || conflict.acceptedSequence() < 1
                        || conflict.acceptedSequence() == Long.MAX_VALUE) {
                    throw new InvalidResponseException();
                }
                throw new SequenceConflictException(conflict);
            }
            if (response.statusCode() != 200) {
                throw new HttpFailureException(response.statusCode(), retryNotBefore(response));
            }
            ServerRegistrationProtocol.Receipt receipt;
            try {
                receipt =
                        mapper.readValue(response.body(), ServerRegistrationProtocol.Receipt.class);
            } catch (RuntimeException e) {
                throw new InvalidResponseException();
            }
            if (receipt == null
                    || receipt.registrationId() == null
                    || receipt.acceptedSequence() < 1
                    || receipt.purchaseMapping() == null) {
                throw new InvalidResponseException();
            }
            return receipt;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Registration interrupted");
        }
    }

    private Instant retryNotBefore(HttpResponse<?> response) {
        if (response.statusCode() != 429 && response.statusCode() != 503) return null;
        String value = response.headers().firstValue("Retry-After").orElse("").strip();
        if (value.isEmpty()) return null;
        try {
            Instant now = clock.instant();
            Instant deadline =
                    value.matches("[0-9]+")
                            ? now.plusSeconds(Long.parseLong(value))
                            : ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME)
                                    .toInstant();
            return deadline.isBefore(now) ? null : deadline;
        } catch (DateTimeException | ArithmeticException | NumberFormatException e) {
            return null;
        }
    }
}
