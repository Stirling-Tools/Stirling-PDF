package stirling.software.proprietary.automation;

import java.util.ArrayList;
import java.util.List;

import org.eclipse.microprofile.openapi.annotations.Operation;

import jakarta.enterprise.inject.Instance;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.api.HiddenApi;
import stirling.software.common.util.Beans;
import stirling.software.common.web.ResponseEntity;
import stirling.software.proprietary.audit.AuditContext;
import stirling.software.proprietary.billing.DocumentUnitCalculator.FileSize;

/**
 * Meters + audits a client-side automation run so a browser-run automation bills like the
 * equivalent server-side policy. The meter endpoint for every automation that executes in the
 * browser (rather than through the billing interceptors). Side-effect only; does no processing
 * itself.
 */
@Slf4j
@HiddenApi
@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/automation")
public class AutomationMeterController {

    /** Cap on input documents accepted per call, guarding against a hostile client payload. */
    private static final int MAX_INPUTS = 10_000;

    /** Cap on operations recorded for the audit label. */
    private static final int MAX_OPERATIONS = 1_000;

    private final Instance<AutomationRunBiller> biller;

    public AutomationMeterController(Instance<AutomationRunBiller> biller) {
        this.biller = biller;
    }

    @POST
    @Path("/meter")
    @Operation(
            summary = "Meter a client-side automation run",
            description =
                    "Records billing + audit for an automation performed in the browser (the"
                            + " Automate tool or the local classification pass). Does no processing"
                            + " itself. Dispatched by the frontend, not for direct use.")
    @stirling.software.common.web.OptionalBody
    public ResponseEntity<Void> meterAutomationRun(
            AutomationMeterRequest body, @Context HttpServletRequest request) {
        List<FileSize> inputs = sanitizeInputs(body);
        if (inputs.isEmpty()) {
            // No billable input set - nothing to charge (an empty run still returns 202).
            return ResponseEntity.accepted().build();
        }

        String automationName =
                body != null && body.automationName() != null && !body.automationName().isBlank()
                        ? body.automationName()
                        : "Automation";
        List<String> steps = sanitizeOperations(body);

        // Stamp the run so the audit trail records it as an automation, like a server-run policy.
        request.setAttribute(AuditContext.REQ_ATTR_POLICY_NAME, automationName);
        request.setAttribute(AuditContext.REQ_ATTR_POLICY_STEPS, steps);

        AutomationRunBiller runBiller = Beans.getIfAvailable(biller);
        if (runBiller != null) {
            try {
                runBiller.recordAutomationRun(
                        inputs,
                        body.source() == null ? AutomationRunSource.PROCESSOR : body.source());
            } catch (RuntimeException e) {
                log.warn(
                        "[automate meter] billing failed; the run already completed unbilled: {}",
                        e.getMessage());
            }
        }
        return ResponseEntity.accepted().build();
    }

    /** Clamp to a sane count and drop malformed entries; negatives are treated as zero. */
    private static List<FileSize> sanitizeInputs(AutomationMeterRequest body) {
        if (body == null || body.inputs() == null) {
            return List.of();
        }
        List<FileSize> out = new ArrayList<>();
        for (InputDoc doc : body.inputs()) {
            if (doc == null) {
                continue;
            }
            int pages = doc.pages() != null ? Math.max(0, doc.pages()) : 0;
            long bytes = doc.bytes() != null ? Math.max(0L, doc.bytes()) : 0L;
            out.add(new FileSize(pages, bytes));
            if (out.size() >= MAX_INPUTS) {
                break;
            }
        }
        return out;
    }

    private static List<String> sanitizeOperations(AutomationMeterRequest body) {
        if (body == null || body.operations() == null) {
            return List.of();
        }
        List<String> out = new ArrayList<>();
        for (String op : body.operations()) {
            if (op != null && !op.isBlank()) {
                out.add(op.trim());
            }
            if (out.size() >= MAX_OPERATIONS) {
                break;
            }
        }
        return out;
    }

    /** Frontend run report. An absent source retains Processor billing. */
    public record AutomationMeterRequest(
            String automationName,
            List<String> operations,
            List<InputDoc> inputs,
            AutomationRunSource source) {}

    /** One input document's page count (0 for non-PDF / unknown) and byte size. */
    public record InputDoc(Integer pages, Long bytes) {}
}
