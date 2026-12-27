package stirling.software.SPDF.config;

import org.springframework.boot.webmvc.error.ErrorAttributes;
import org.springframework.http.server.observation.DefaultServerRequestObservationConvention;
import org.springframework.http.server.observation.ServerRequestObservationContext;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.ServletWebRequest;

import io.micrometer.common.KeyValue;
import io.micrometer.common.KeyValues;

import jakarta.servlet.http.HttpServletRequest;

import lombok.RequiredArgsConstructor;

import stirling.software.common.util.FailureReason;

/** Adds why a request failed to http.server.requests, next to its path and status. */
@Component
@RequiredArgsConstructor
public class FailureReasonConvention extends DefaultServerRequestObservationConvention {

    private final ErrorAttributes errorAttributes;

    @Override
    public KeyValues getLowCardinalityKeyValues(ServerRequestObservationContext context) {
        return super.getLowCardinalityKeyValues(context)
                .and(KeyValue.of("reason", reason(context).tag()));
    }

    private FailureReason reason(ServerRequestObservationContext context) {
        // Also asked when the request starts, before there is a response
        if (context.getResponse() == null) {
            return FailureReason.NONE;
        }
        HttpServletRequest request = context.getCarrier();
        if (request.getAttribute(FailureReason.REQUEST_ATTRIBUTE) instanceof FailureReason known) {
            return known;
        }
        FailureReason byStatus = FailureReason.ofStatus(context.getResponse().getStatus());
        Throwable failure = context.getError();
        if (failure == null) {
            failure = errorAttributes.getError(new ServletWebRequest(request));
        }
        if (failure == null) {
            return byStatus;
        }
        FailureReason byFailure = FailureReason.of(failure);
        return byFailure == FailureReason.ERROR && byStatus != FailureReason.NONE
                ? byStatus
                : byFailure;
    }
}
