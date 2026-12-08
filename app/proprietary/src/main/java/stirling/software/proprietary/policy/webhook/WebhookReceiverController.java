package stirling.software.proprietary.policy.webhook;

import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;

import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestHeader;
import org.jboss.resteasy.reactive.RestPath;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.web.ResponseStatusException;
import stirling.software.proprietary.policy.source.Source;
import stirling.software.proprietary.policy.source.SourceStore;
import stirling.software.proprietary.policy.trigger.WebhookTrigger;

@Slf4j
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/webhooks")
@HiddenApi
@RequiredArgsConstructor
@Tag(name = "Webhooks", description = "Inbound webhook source receiver")
public class WebhookReceiverController {

    static final String SIGNATURE_HEADER = "X-Stirling-Signature";
    static final String FILENAME_HEADER = "X-Stirling-Filename";
    private static final String WEBHOOK_TYPE = "webhook";

    private final SourceStore sourceStore;
    private final WebhookSpool spool;
    private final WebhookTrigger webhookTrigger;
    private final ApplicationProperties applicationProperties;

    @POST
    @Path("/{webhookId}")
    @Operation(
            summary = "Deliver a document to a webhook source",
            description =
                    "The body is the raw document; sign it with the source's secret and present"
                            + " 'sha256=<hex>' in the X-Stirling-Signature header. Returns 202 once"
                            + " the document is spooled for the referencing policies.")
    public ResponseEntity<WebhookDeliveryResponse> receive(
            @RestPath String webhookId,
            @RestHeader(SIGNATURE_HEADER) String signature,
            @RestHeader(FILENAME_HEADER) String filename,
            @Context HttpServletRequest request) {
        if (!WebhookIds.isValidId(webhookId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such webhook");
        }
        Source source = findWebhookSource(webhookId);
        if (source == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such webhook");
        }

        WebhookConfig config = WebhookConfig.from(source.options());
        byte[] body = readBoundedBody(request);
        if (!WebhookSignatures.verify(config.signingSecret(), body, signature)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid signature");
        }
        if (!source.enabled()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN, "Webhook source is paused; deliveries are not accepted");
        }
        if (body.length == 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Empty request body");
        }

        String storedName = stageToSpool(webhookId, filename, body);

        webhookTrigger.fireForWebhook(webhookId);
        log.info(
                "Accepted webhook delivery '{}' ({} bytes) for {}",
                storedName,
                body.length,
                webhookId);
        return ResponseEntity.accepted()
                .contentType(MediaType.APPLICATION_JSON)
                .body(new WebhookDeliveryResponse(true, storedName, body.length));
    }

    private Source findWebhookSource(String webhookId) {
        for (Source source : sourceStore.all()) {
            if (!WEBHOOK_TYPE.equals(source.type())) {
                continue;
            }
            Object configured = source.options().get(WebhookConfig.WEBHOOK_ID_OPTION);
            if (configured != null && configured.toString().equals(webhookId)) {
                return source;
            }
        }
        return null;
    }

    private String stageToSpool(String webhookId, String filename, byte[] body) {
        try {
            return WebhookSpool.displayName(
                    spool.store(webhookId, filename, body).getFileName().toString());
        } catch (IOException e) {
            log.error("Could not spool webhook delivery for {}: {}", webhookId, e.getMessage());
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR, "Could not store delivery");
        }
    }

    private byte[] readBoundedBody(HttpServletRequest request) {
        long maxBytes = applicationProperties.getPolicies().getWebhookMaxBytes();
        long declared = request.getContentLengthLong();
        if (declared < 0) {
            throw new ResponseStatusException(
                    HttpStatus.LENGTH_REQUIRED, "A Content-Length header is required");
        }
        if (declared > maxBytes) {
            throw new ResponseStatusException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "Delivery exceeds the " + maxBytes + "-byte limit");
        }
        byte[] body = new byte[(int) declared];
        int total = 0;
        try (InputStream in = request.getInputStream()) {
            int read;
            while (total < body.length
                    && (read = in.read(body, total, body.length - total)) != -1) {
                total += read;
            }
            if (total == body.length && in.read() != -1) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST, "Body exceeds the declared Content-Length");
            }
        } catch (IOException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Could not read request body");
        }
        return total == body.length ? body : Arrays.copyOf(body, total);
    }

    public record WebhookDeliveryResponse(boolean accepted, String filename, int bytes) {}
}
