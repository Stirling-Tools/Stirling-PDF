package stirling.software.saas.sso;

import java.util.Map;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Validates ceremony tokens without invoking the normal filter's personal-team provisioning. */
@RestController
@Profile("saas")
@RequestMapping("/api/v1/company-sso")
public class CompanySsoController {
    private final CompanySsoService service;
    private final JwtDecoder decoder;
    private final CompanySsoRateLimiter rateLimiter;

    public CompanySsoController(
            CompanySsoService service,
            @Qualifier("jwtDecoder") JwtDecoder decoder,
            CompanySsoRateLimiter rateLimiter) {
        this.service = service;
        this.decoder = decoder;
        this.rateLimiter = rateLimiter;
    }

    public record SaveRequest(String metadataXml) {}

    public record ConfirmRequest(UUID connectionId, int revision, boolean confirmed) {
        void check() {
            if (!confirmed || connectionId == null || revision < 1)
                throw new CompanySsoException(
                        "CONFIRMATION_REQUIRED", "Confirm the change in SSO settings.");
        }
    }

    public record DiscoverRequest(String email) {}

    public record StartRequest(UUID connectionId) {}

    public record CompleteRequest(String attempt, String originalAccessToken) {}

    public record Failure(String code, String message, UUID connectionId) {}

    @GetMapping("/settings")
    public CompanySsoService.Settings settings(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization) {
        return service.settings(bearer(authorization));
    }

    @PostMapping("/settings")
    public void save(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @RequestBody SaveRequest request) {
        service.save(bearer(authorization), request.metadataXml());
    }

    @PostMapping("/activate")
    public void activate(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @RequestBody ConfirmRequest request) {
        request.check();
        service.activate(bearer(authorization), request.connectionId(), request.revision());
    }

    @PostMapping("/require")
    public void requireSso(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @RequestBody ConfirmRequest request) {
        request.check();
        service.setRequired(
                bearer(authorization), request.connectionId(), request.revision(), true);
    }

    @PostMapping("/optional")
    public void makeOptional(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @RequestBody ConfirmRequest request) {
        request.check();
        service.setRequired(
                bearer(authorization), request.connectionId(), request.revision(), false);
    }

    @PostMapping("/discover")
    public Map<String, UUID> discover(@RequestBody DiscoverRequest request) {
        rateLimiter.check();
        return Map.of("connectionId", service.discover(request.email()));
    }

    @PostMapping("/start")
    public CompanySsoService.LoginStart start(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false)
                    String authorization,
            @RequestBody StartRequest request) {
        rateLimiter.check();
        return service.start(
                request.connectionId(), authorization == null ? null : bearer(authorization));
    }

    @PostMapping("/complete")
    public CompanySsoService.Completed complete(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @RequestBody CompleteRequest request) {
        return service.complete(
                request.attempt(),
                bearer(authorization),
                request.originalAccessToken() == null
                        ? null
                        : decode(request.originalAccessToken()));
    }

    @ExceptionHandler(CompanySsoException.class)
    public ResponseEntity<Failure> failure(CompanySsoException e) {
        HttpStatus status =
                "TOO_MANY_REQUESTS".equals(e.getCode())
                        ? HttpStatus.TOO_MANY_REQUESTS
                        : HttpStatus.BAD_REQUEST;
        return ResponseEntity.status(status)
                .body(new Failure(e.getCode(), e.getMessage(), e.getConnectionId()));
    }

    private Jwt bearer(String authorization) {
        if (authorization == null || !authorization.startsWith("Bearer ")) throw invalid();
        return decode(authorization.substring(7));
    }

    private Jwt decode(String token) {
        try {
            Jwt jwt = decoder.decode(token);
            if (jwt.getAudience() == null
                    || !jwt.getAudience().contains("authenticated")
                    || jwt.getSubject() == null
                    || jwt.getClaimAsString("session_id") == null
                    || !"authenticated".equals(jwt.getClaimAsString("role"))
                    || Boolean.TRUE.equals(jwt.getClaimAsBoolean("is_anonymous"))) throw invalid();
            UUID.fromString(jwt.getSubject());
            UUID.fromString(jwt.getClaimAsString("session_id"));
            return jwt;
        } catch (JwtException | IllegalArgumentException e) {
            throw invalid();
        }
    }

    private static CompanySsoException invalid() {
        return new CompanySsoException("SIGN_IN_REQUIRED", "Sign in again to continue.");
    }
}
