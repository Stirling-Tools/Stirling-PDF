package stirling.software.saas.serverregistration;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;
import stirling.software.common.annotations.api.HiddenApi;
import java.time.Duration;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ProblemDetail;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;


import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

import stirling.software.common.cluster.RateLimitStore;
import stirling.software.proprietary.serverregistration.ServerRegistrationProtocol;
import stirling.software.proprietary.serverregistration.ServerRegistrationProtocol.Receipt;
import stirling.software.proprietary.serverregistration.ServerRegistrationProtocol.RegistrationRequest;
import stirling.software.proprietary.serverregistration.ServerRegistrationProtocol.SyncRequest;

/**
 * Public transport with proof/credential authentication inside each operation, never a user
 * session.
 */
@HiddenApi

@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
@stirling.software.common.annotations.HttpEndpoint
@Path(ServerRegistrationProtocol.PATH)
@ConditionalOnProperty(name = "stirling.server-registration.enabled", havingValue = "true")
public class ServerLicenseRegistrationController {
    private final KeygenServerLicenseVerifier verifier;
    private final ServerLicenseRegistrationStore store;
    private final RateLimitStore rateLimits;

    public ServerLicenseRegistrationController(
            KeygenServerLicenseVerifier verifier,
            ServerLicenseRegistrationStore store,
            RateLimitStore rateLimits) {
        this.verifier = verifier;
        this.store = store;
        this.rateLimits = rateLimits;
    }

    /** Validates live license ownership before any tracking record can be created. */
    @POST
    public Receipt register(@Valid RegistrationRequest request,
            @Context HttpServletRequest http) {
        rateLimit("bootstrap", http.getRemoteAddr(), 30);
        return store.register(
                request, verifier.verify(request.licenseProof(), request.machineFingerprint()));
    }

    /** Accepts sequenced counts only from the persisted registration credential. */
    @POST
    @Path("/sync")
    public Receipt sync(@Valid SyncRequest request,
            @Context HttpServletRequest http) {
        rateLimit("sync", http.getRemoteAddr(), 120);
        return store.sync(request);
    }

    /** Rejects malformed bodies without rendering credential-bearing field errors. */
    public ProblemDetail invalidRequest() {
        return ProblemDetail.forStatusAndDetail(
                HttpStatus.BAD_REQUEST, "Invalid registration request");
    }

    // Quarkus forms of Spring's MethodArgumentNotValid / HttpMessageNotReadable exceptions.
    @org.jboss.resteasy.reactive.server.ServerExceptionMapper({
        jakarta.validation.ConstraintViolationException.class,
        tools.jackson.core.JacksonException.class,
        jakarta.ws.rs.BadRequestException.class
    })
    public jakarta.ws.rs.core.Response invalidRequestMapping(Throwable e) {
        return stirling.software.common.web.ExceptionResponses.toResponse(invalidRequest(), 200);
    }

    /** Exposes recovery information only after the store authenticates the tracking credential. */
    public ResponseEntity<ServerRegistrationProtocol.SequenceConflict> sequenceConflict(
            ServerLicenseRegistrationStore.SequenceConflictException failure) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(failure.conflict());
    }

    @org.jboss.resteasy.reactive.server.ServerExceptionMapper(ServerLicenseRegistrationStore.SequenceConflictException.class)
    public jakarta.ws.rs.core.Response sequenceConflictMapping(ServerLicenseRegistrationStore.SequenceConflictException e) {
        return stirling.software.common.web.ExceptionResponses.toResponse(sequenceConflict(e), 200);
    }

    private void rateLimit(String operation, String address, long capacity) {
        if (!rateLimits
                .tryConsume(
                        "server-registration:" + operation + ":" + address,
                        capacity,
                        Duration.ofMinutes(1))
                .allowed()) {
            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS, "Registration rate limit exceeded");
        }
    }
}
