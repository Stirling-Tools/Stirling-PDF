package stirling.software.SPDF.config;

import java.io.IOException;

import org.springframework.boot.webmvc.error.ErrorAttributes;
import org.springframework.http.server.observation.DefaultServerRequestObservationConvention;
import org.springframework.http.server.observation.ServerRequestObservationContext;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.multipart.MultipartException;

import io.micrometer.common.KeyValues;

import lombok.RequiredArgsConstructor;

import stirling.software.SPDF.exception.GlobalExceptionHandler;
import stirling.software.common.util.FailureReason;

/** Adds why a request failed to http.server.requests, next to its path and status. */
@Component
@RequiredArgsConstructor
public class FailureReasonConvention extends DefaultServerRequestObservationConvention {

    private final ErrorAttributes errorAttributes;

    @Override
    public KeyValues getLowCardinalityKeyValues(ServerRequestObservationContext context) {
        return super.getLowCardinalityKeyValues(context).and("reason", reason(context).tag());
    }

    private FailureReason reason(ServerRequestObservationContext context) {
        // Also asked when the request starts, before there is a response
        if (context.getResponse() == null) {
            return FailureReason.NONE;
        }
        Throwable failure =
                context.getError() != null
                        ? context.getError()
                        : errorAttributes.getError(new ServletWebRequest(context.getCarrier()));
        if (isDisconnect(failure)) {
            return FailureReason.DISCONNECTED;
        }
        FailureReason byFailure = FailureReason.of(failure);
        int status = context.getResponse().getStatus();
        // An error after the response has started leaves its status at 200
        return byFailure == FailureReason.ERROR && (failure == null || status >= 400)
                ? FailureReason.ofStatus(status)
                : byFailure;
    }

    // Other types, such as a database error, mean that a server of ours hung up and not the user
    private static boolean isDisconnect(Throwable failure) {
        return (failure instanceof IOException || failure instanceof MultipartException)
                && GlobalExceptionHandler.clientDisconnectCause(failure) != null;
    }
}
