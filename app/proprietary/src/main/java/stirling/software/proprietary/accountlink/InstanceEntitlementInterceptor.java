package stirling.software.proprietary.accountlink;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

import io.quarkus.arc.properties.UnlessBuildProperty;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Instance;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.AutoJobPostMapping;
import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.security.SecurityContextHolder;
import stirling.software.common.service.AutomationRunContext;
import stirling.software.common.service.InternalApiClient;
import stirling.software.common.util.Annotations;
import stirling.software.common.util.Beans;
import stirling.software.common.util.TempFile;
import stirling.software.common.util.TempFileManager;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MultipartFile;
import stirling.software.common.web.MultipartRequests;
import stirling.software.common.web.mvc.HandlerInterceptor;
import stirling.software.common.web.mvc.HandlerMethod;
import stirling.software.common.web.mvc.ModelAndView;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.proprietary.billing.AiCallRecord;
import stirling.software.proprietary.billing.BillingCategory;
import stirling.software.proprietary.billing.DocumentUnitCalculator;
import stirling.software.proprietary.billing.DocumentUnitCalculator.FileSize;
import stirling.software.proprietary.billing.UnitCalcPolicy;
import stirling.software.proprietary.policy.controller.PolicyRunRoutes;
import stirling.software.proprietary.security.model.ApiKeyAuthenticationToken;

/**
 * Request-time gate + meter for combined billing. {@code preHandle} blocks billable (API / AI /
 * automation) work once the applicable allowance is spent. Manual tools, Enterprise licenses and
 * direct PDF tool API calls covered by Server licenses pass through. {@code afterCompletion} costs
 * the op and accrues it unless the Server license includes it.
 *
 * <p>The ledger follows the gate's own reason rather than re-deriving linked-ness, so the two
 * cannot disagree. Only the cloud one sits behind {@code …metering.enabled}: with it off a linked
 * instance accrues nothing while the free tier still meters and holds. Enterprise usage stays in
 * the local ledger even when linked, so it cannot become PAYG spend.
 */
@Slf4j
@ApplicationScoped
@UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
@ConditionalOnProperty(
        name = "stirling.billing.account-link.enabled",
        havingValue = "true",
        matchIfMissing = true)
public class InstanceEntitlementInterceptor implements HandlerInterceptor {

    private static final String ATTR_CATEGORY =
            InstanceEntitlementInterceptor.class.getName() + ".category";
    private static final String ATTR_REASON =
            InstanceEntitlementInterceptor.class.getName() + ".reason";
    private static final String ATTR_SIZES =
            InstanceEntitlementInterceptor.class.getName() + ".sizes";

    private final InstanceEntitlementGate gate;
    private final EntitlementCache entitlementCache;
    private final Instance<UsageMeterService> meterProvider;
    private final FreeTierUsageService freeTierUsageService;
    private final TempFileManager tempFileManager;

    public InstanceEntitlementInterceptor(
            InstanceEntitlementGate gate,
            EntitlementCache entitlementCache,
            Instance<UsageMeterService> meterProvider,
            FreeTierUsageService freeTierUsageService,
            TempFileManager tempFileManager) {
        this.gate = gate;
        this.entitlementCache = entitlementCache;
        this.meterProvider = meterProvider;
        this.freeTierUsageService = freeTierUsageService;
        this.tempFileManager = tempFileManager;
    }

    @Override
    public boolean preHandle(
            HttpServletRequest request, HttpServletResponse response, Object handler)
            throws Exception {
        GateDecision decision;
        try {
            // API-key tool calls are billable (category API); stash the category for the meter.
            boolean apiKey =
                    SecurityContextHolder.getContext().getAuthentication()
                            instanceof ApiKeyAuthenticationToken;
            BillingCategory category = BillableOperationClassifier.categorize(request, apiKey);
            // API bills only for actual tool endpoints (@AutoJobPostMapping), matching the SaaS
            // scope gate; a non-tool API-key call (info / config / download) is not billed.
            if (category == BillingCategory.API && !isToolEndpoint(handler)) {
                category = BillingCategory.BYPASSED;
            }
            request.setAttribute(ATTR_CATEGORY, category);
            // A policy run kicks off billable automation, so block it up front when unentitled
            // rather than after its first tool. It carries no automation header itself (category
            // BYPASSED), so it's gated here but metered only via its dispatched sub-steps - keeping
            // the BYPASSED meter category avoids double-counting.
            boolean policyRun = PolicyRunRoutes.matches(request);
            boolean billable = category != BillingCategory.BYPASSED || policyRun;
            decision = gate.evaluate(billable, category == BillingCategory.API && !policyRun);
        } catch (RuntimeException e) {
            // Fail open: an inability to resolve entitlement (e.g. a DB or SaaS blip) must never
            // turn into a hard block on billable work.
            log.debug("Account-link gate evaluation failed; allowing request", e);
            return true;
        }
        if (decision.allowed()) {
            request.setAttribute(ATTR_REASON, decision.reason());
            return true;
        }

        log.debug("Account-link gate blocked {} ({})", request.getRequestURI(), decision.reason());
        response.setStatus(HttpStatus.PAYMENT_REQUIRED.value());
        response.setContentType("application/json");
        response.getWriter()
                .write(
                        "{\"error\":\"ACCOUNT_LINK_REQUIRED\",\"reason\":\""
                                + decision.reason().name()
                                + "\""
                                + (decision.reason() == GateDecision.Reason.GRACE_EXPIRED
                                        ? ",\"message\":\"Cloud processing is paused because this server's offline allowance expired. Ask an administrator to restore its Stirling Cloud connection.\""
                                        : "")
                                + "}");
        return false;
    }

    /**
     * True when the handler is a tool endpoint - carries {@link AutoJobPostMapping} on the method
     * or its controller. Mirrors the SaaS scope gate so API-key calls bill only on tool endpoints.
     */
    private static boolean isToolEndpoint(Object handler) {
        if (!(handler instanceof HandlerMethod hm)) {
            return false;
        }
        return Annotations.find(hm.getMethod(), AutoJobPostMapping.class) != null
                || Annotations.find(hm.getBeanType(), AutoJobPostMapping.class) != null;
    }

    /**
     * The automation run id ({@link AutomationRunContext#RUN_ID_HEADER}) when this is a genuine
     * internal dispatch (carries {@link InternalApiClient#AUTOMATION_HEADER}); {@code null}
     * otherwise. Gated on the automation header so a raw caller can't pin a run id to collapse its
     * separate calls into one charge - the same trust boundary the SaaS interceptor applies.
     */
    private static String automationRunId(HttpServletRequest request) {
        if (request.getHeader(InternalApiClient.AUTOMATION_HEADER) == null) {
            return null;
        }
        String runId = request.getHeader(AutomationRunContext.RUN_ID_HEADER);
        return runId != null && !runId.isBlank() ? runId : null;
    }

    /**
     * The per-document id ({@link AutomationRunContext#DOCUMENT_ID_HEADER}) on a genuine internal
     * dispatch, else {@code null} - same automation-header trust boundary as {@link
     * #automationRunId}. Each source document gets its own charge grouping and step allowance.
     */
    private static String automationDocumentId(HttpServletRequest request) {
        if (request.getHeader(InternalApiClient.AUTOMATION_HEADER) == null) {
            return null;
        }
        String documentId = request.getHeader(AutomationRunContext.DOCUMENT_ID_HEADER);
        return documentId != null && !documentId.isBlank() ? documentId : null;
    }

    @Override
    public void afterCompletion(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler,
            Exception ex) {
        // Meter successful billable ops only.
        if (ex != null || response.getStatus() >= 400) {
            return;
        }
        if (!(request.getAttribute(ATTR_CATEGORY) instanceof BillingCategory category)
                || category == BillingCategory.BYPASSED) {
            return;
        }
        // Bill AI only when this server's own engine ran: Stirling Cloud bills its own work, and a
        // route that never reached an engine did none.
        if (category == BillingCategory.AI
                && !AiCallRecord.ranLocally(request.getAttribute(AiCallRecord.attributeName()))) {
            return;
        }
        try {
            Object reason = request.getAttribute(ATTR_REASON);
            if (reason == GateDecision.Reason.SERVER_LICENSE) {
                return;
            }
            if (reason == GateDecision.Reason.FREE_TIER
                    || reason == GateDecision.Reason.ENTERPRISE_LICENSE) {
                MeteredOp op = measure(request, UnitCalcPolicy.DEFAULT);
                if (op != null) {
                    freeTierUsageService.accrue(category, op.units(), op.dedupKey());
                }
                return;
            }
            UsageMeterService meter = Beans.getIfAvailable(meterProvider);
            if (meter == null) {
                return; // cloud metering switch off
            }
            InstanceEntitlement ent = entitlementCache.current().orElse(null);
            if (ent == null || ent.unitCalcPolicy() == null || ent.periodStart() == null) {
                // Not yet synced (no policy/period) — can't compute units; skip until next sync.
                return;
            }
            MeteredOp op = measure(request, ent.unitCalcPolicy());
            if (op != null) {
                meter.accrue(
                        ent.periodStart(),
                        category,
                        op.units(),
                        op.dedupKey(),
                        ent.automationStepLimit());
            }
        } catch (RuntimeException e) {
            // Metering must never affect the response that already completed.
            log.debug("Usage metering failed for {}", request.getRequestURI(), e);
        }
    }

    private record MeteredOp(long units, String dedupKey) {}

    /**
     * The instance is authoritative for units: SaaS never sees the file, so small page-heavy PDFs
     * must be page-counted to avoid underbilling. No non-empty inputs means no charge.
     */
    private MeteredOp measure(HttpServletRequest request, UnitCalcPolicy policy) {
        @SuppressWarnings("unchecked")
        List<FileSize> sizes = (List<FileSize>) request.getAttribute(ATTR_SIZES);
        if (sizes == null || sizes.isEmpty()) {
            return null;
        }
        {
            // Prefer the per-document key so each source document has its own step allowance;
            // fall back to the whole-run key for automation sub-steps with no document id. A
            // standalone op has no key (null) and always accrues - each call is its own charge.
            String runKey = automationDocumentId(request);
            if (runKey == null) {
                runKey = automationRunId(request);
            }
            long units = DocumentUnitCalculator.unitsForGroup(sizes, policy);
            return new MeteredOp(units, runKey);
        }
    }

    /** Sizes the uploads while they still exist; Quarkus deletes them when the request ends. */
    @Override
    public void postHandle(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler,
            ModelAndView mav) {
        if (!(request.getAttribute(ATTR_CATEGORY) instanceof BillingCategory category)
                || category == BillingCategory.BYPASSED) {
            return;
        }
        List<TempFile> temps = new ArrayList<>();
        try {
            List<FileSize> sizes = new ArrayList<>();
            for (List<MultipartFile> files : MultipartRequests.getMultiFileMap(request).values()) {
                for (MultipartFile f : files) {
                    if (f.getSize() <= 0) {
                        continue; // skip empty parts, matching SaaS's non-empty input filter
                    }
                    sizes.add(new FileSize(pageCount(f, temps), f.getSize()));
                }
            }
            request.setAttribute(ATTR_SIZES, sizes);
        } catch (RuntimeException e) {
            log.debug("Usage sizing failed for {}", request.getRequestURI(), e);
        } finally {
            for (TempFile temp : temps) {
                try {
                    temp.close();
                } catch (RuntimeException cleanup) {
                    log.debug("Temp file cleanup failed: {}", cleanup.getMessage());
                }
            }
        }
    }

    /**
     * Page count via jpdfium (parser-identical to SaaS); 0 for a non-PDF or unreadable input. A PDF
     * is materialised to a managed temp file (added to {@code temps} for the caller to close) so
     * jpdfium can read it; a non-PDF needs no temp.
     */
    private int pageCount(MultipartFile file, List<TempFile> temps) {
        if (!isPdf(file)) {
            return 0;
        }
        try {
            TempFile temp = tempFileManager.createManagedTempFile(".bin");
            temps.add(temp);
            try (InputStream in = file.getInputStream();
                    OutputStream out = Files.newOutputStream(temp.getPath())) {
                in.transferTo(out);
            }
            try (PdfDocument doc = PdfDocument.open(temp.getPath())) {
                return doc.pageCount();
            }
        } catch (IOException | RuntimeException e) {
            // Malformed / encrypted / unreadable -> byte axis only, matching the SaaS classifier.
            log.debug(
                    "Page count unavailable for {}; metering on bytes only",
                    file.getOriginalFilename());
            return 0;
        }
    }

    private static boolean isPdf(MultipartFile file) {
        String contentType = file.getContentType();
        if (contentType != null && contentType.toLowerCase().contains("pdf")) {
            return true;
        }
        String name = file.getOriginalFilename();
        return name != null && name.toLowerCase().endsWith(".pdf");
    }
}
