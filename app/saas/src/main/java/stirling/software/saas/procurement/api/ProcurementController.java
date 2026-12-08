package stirling.software.saas.procurement.api;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Context;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.RestQuery;
import stirling.software.common.annotations.api.HiddenApi;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

import stirling.software.common.web.HttpHeaders;
import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.MediaType;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;


import jakarta.servlet.http.HttpServletRequest;

import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.saas.procurement.config.ProcurementConfigurationProperties;
import stirling.software.saas.procurement.legal.AgreementSigning;
import stirling.software.saas.procurement.model.ProcurementAgreementSignature;
import stirling.software.saas.procurement.model.ProcurementDeal;
import stirling.software.saas.procurement.model.ProcurementQuote;
import stirling.software.saas.procurement.model.QuoteDetails;
import stirling.software.saas.procurement.pricing.PricingRates;
import stirling.software.saas.procurement.pricing.ProcurementPricingService;
import stirling.software.saas.procurement.pricing.QuoteConfig;
import stirling.software.saas.procurement.pricing.QuoteLineItem;
import stirling.software.saas.procurement.service.BelowMinimumDealException;
import stirling.software.saas.procurement.service.ProcurementService;
import stirling.software.saas.procurement.service.ProcurementService.ContractPeriod;
import stirling.software.saas.security.UserTeamResolver;
import stirling.software.saas.util.AuthenticationUtils;

import tools.jackson.databind.ObjectMapper;

/**
 * The enterprise procurement journey for a linked team: read the deal snapshot, start/extend a
 * (mock-licensed) trial, build a server-priced quote, and accept it. Stripe checkout itself is a
 * Supabase edge function the portal calls with the accepted quote — this controller never touches
 * Stripe. The caller's team is resolved from the authenticated principal; a team id is never
 * trusted from the request. Mutations require the team leader.
 */
@Slf4j
@HiddenApi

@stirling.software.common.annotations.HttpEndpoint
@stirling.software.common.web.FormOrQueryParams
@Path("/api/v1/procurement")
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
public class ProcurementController {

    // Local mapper to parse the stored line-items JSON; the saas context exposes no injectable
    // ObjectMapper bean.
    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    /** Error code for a quote under the minimum deal size; the builder keys on it. */
    static final String QUOTE_BELOW_MINIMUM = "quote_below_minimum";

    private final ProcurementService procurement;
    private final ProcurementPricingService pricing;
    private final UserTeamResolver userTeamResolver;
    private final UserRepository userRepository;
    private final ProcurementConfigurationProperties config;

    public ProcurementController(
            ProcurementService procurement,
            ProcurementPricingService pricing,
            UserTeamResolver userTeamResolver,
            UserRepository userRepository,
            ProcurementConfigurationProperties config) {
        this.procurement = Objects.requireNonNull(procurement);
        this.pricing = Objects.requireNonNull(pricing);
        this.userTeamResolver = Objects.requireNonNull(userTeamResolver);
        this.userRepository = Objects.requireNonNull(userRepository);
        this.config = Objects.requireNonNull(config);
    }

    // ---- request / response DTOs -------------------------------------------

    public record QuoteRequest(
            long volume,
            int users,
            int intensity, // policy posture (runs/PDF): 2 / 4 / 7; 0 → default Governed
            double sizeMult, // PDF-size tier multiplier: 1.0 / 1.4 / 2.4; 0 → no uplift
            String deployment,
            int termYears,
            String serviceLevel,
            boolean indemnification,
            boolean training,
            boolean qbr,
            String currency,
            String businessName,
            // Buyer / AP details (all optional). Country + currency intentionally out of scope.
            String contactName,
            String contactEmail,
            String addressLine1,
            String addressLine2,
            String city,
            String region,
            String postalCode,
            String poNumber,
            String taxId) {
        QuoteConfig toConfig() {
            return new QuoteConfig(
                    volume,
                    users,
                    intensity,
                    sizeMult,
                    deployment,
                    termYears,
                    serviceLevel,
                    indemnification,
                    training,
                    qbr,
                    currency);
        }

        QuoteDetails toDetails() {
            return new QuoteDetails(
                    businessName,
                    contactName,
                    contactEmail,
                    addressLine1,
                    addressLine2,
                    city,
                    region,
                    postalCode,
                    poNumber,
                    taxId);
        }
    }

    public record QuoteResponse(
            Long quoteId,
            String quoteNumber,
            String status,
            String currency,
            long annualNetMinor,
            long tcvMinor,
            // First post-term renewal fee after the CPI escalator, and that escalator as a whole
            // percent — the committed term is flat, so these describe only the auto-renewal.
            long renewalAnnualNetMinor,
            int cpiRatePct,
            List<QuoteLineItem> lineItems,
            String validUntil,
            String stripeQuoteId,
            String invoiceUrl,
            String invoicePdf,
            QuoteConfigEcho config) {}

    /**
     * The inputs the quote was priced from, echoed back so the builder can seed itself when the
     * buyer re-edits an existing quote. {@code users} is the licensed seat count, 0 when unset.
     */
    public record QuoteConfigEcho(
            long volume,
            int users,
            int intensity,
            double sizeMult,
            String deployment,
            int termYears,
            String serviceLevel,
            boolean indemnification,
            boolean training,
            boolean qbr,
            String currency,
            String businessName,
            String contactName,
            String contactEmail,
            String addressLine1,
            String addressLine2,
            String city,
            String region,
            String postalCode,
            String poNumber,
            String taxId) {}

    /** Trial setup captured before the trial starts: deployment target + seat count. */
    /**
     * Setup step 2 collects the buying entity; all of it is optional so an older client still
     * starts.
     */
    public record StartTrialRequest(
            String deployment,
            int users,
            String businessName,
            String contactName,
            String contactEmail,
            String inviteEmails) {}

    public record SnapshotResponse(
            Long dealId,
            String stage,
            String deployment,
            int seats,
            String trialStartedAt,
            String trialEndsAt,
            int trialExtensionsUsed,
            boolean licensed,
            String licenseKey,
            // Version label of the signed agreement PDF available for download, else null.
            String agreementSignedVersion,
            // Buying entity captured at trial setup; null on deals started before that step.
            String businessName,
            String contactName,
            String contactEmail,
            QuoteResponse latestQuote,
            // Smallest annual fee a quote may come to (minor units), so the builder can say so
            // before the buyer prices one; 0 when there is no floor.
            long minAnnualNetMinor,
            // The deployment the licence is issued for: the current quote's once one exists, else
            // the trial's. Setup steps and the offline licence follow this, not {@code deployment}.
            String entitledDeployment,
            // The rates quotes are priced from, so the builder's live estimate uses the same ones.
            PricingRates rateCard,
            // How many times the trial may be extended, so the page can say when it can't be.
            int maxTrialExtensions) {

        /** The snapshot of a team with no deal yet. */
        static SnapshotResponse empty(
                long minAnnualNetMinor, PricingRates rateCard, int maxTrialExtensions) {
            return new SnapshotResponse(
                    null,
                    null,
                    null,
                    0,
                    null,
                    null,
                    0,
                    false,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    minAnnualNetMinor,
                    null,
                    rateCard,
                    maxTrialExtensions);
        }
    }

    /** The filled agreement for review: registry metadata + the rendered markdown body. */
    public record AgreementDocumentResponse(
            String docId,
            String version,
            String versionLabel,
            String displayName,
            String effectiveDate,
            String status,
            String markdown) {}

    /** Buyer-supplied signing inputs from the agreement stage. */
    public record SignAgreementRequest(
            String customerLegalName,
            String signatoryName,
            String signatoryTitle,
            boolean authorityConfirmed) {}

    public record SignAgreementResponse(Long signatureId, String versionLabel, boolean pdfStored) {}

    // ---- endpoints ----------------------------------------------------------

    /**
     * The team's deal snapshot. Always 200 with a single shape; an unstarted procurement returns an
     * empty snapshot ({@code dealId == null}) so the portal can render the "start" state without
     * special-casing an empty body.
     */
    @GET
    @RolesAllowed({"**"})
    public ResponseEntity<SnapshotResponse> snapshot() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Optional<User> caller = currentUser(auth);
        Optional<Long> callerTeam = caller.flatMap(userTeamResolver::teamId);
        if (callerTeam.isEmpty()) return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        Long teamId = callerTeam.get();
        // The licence key is the team's secret entitlement — leader-only. Members still see the
        // journey (stage, trial, quote) but the key is withheld; the .lic file is likewise gated.
        boolean leader = userTeamResolver.isLeader(caller.get());
        return ResponseEntity.ok(
                procurement
                        .getDeal(teamId)
                        .map(d -> toSnapshot(d, leader))
                        .orElseGet(this::emptySnapshot));
    }

    private SnapshotResponse emptySnapshot() {
        return SnapshotResponse.empty(
                config.getMinAnnualNetMinor(), pricing.rates(), config.getMaxTrialExtensions());
    }

    /**
     * Download the offline / air-gapped licence file (.lic) for the team — available for an
     * air-gapped deployment from the trial licence onward. 404 when there's no licence yet or the
     * deployment isn't air-gapped, so we don't leak that a licence exists.
     */
    @GET
    @Path("/license/file")
    @RolesAllowed({"**"})
    public ResponseEntity<String> licenseFile() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        // Leader-only: the offline .lic is the team's portable entitlement, not a member artefact.
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        return procurement
                .offlineLicenseFile(teamId)
                .<ResponseEntity<String>>map(
                        cert ->
                                ResponseEntity.ok()
                                        .header(
                                                HttpHeaders.CONTENT_DISPOSITION,
                                                "attachment; filename=\"stirling-enterprise.lic\"")
                                        .contentType(MediaType.TEXT_PLAIN)
                                        .body(cert))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /** Mark the account as looking at enterprise. Idempotent; never disturbs an existing deal. */
    @POST
    @Path("/interest")
    @RolesAllowed({"**"})
    public ResponseEntity<SnapshotResponse> recordInterest() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        return ResponseEntity.ok(toSnapshot(procurement.recordInterest(teamId), true));
    }

    @POST
    @Path("/trial/start")
    @RolesAllowed({"**"})
    @stirling.software.common.web.OptionalBody
    public ResponseEntity<SnapshotResponse> startTrial(StartTrialRequest request) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        // Body is optional so an older client (no setup step) still starts a cloud trial.
        String deployment = request != null ? request.deployment() : null;
        int seats = request != null ? request.users() : 0;
        ProcurementDeal deal;
        try {
            deal =
                    procurement.startTrial(
                            teamId,
                            deployment,
                            seats,
                            request != null ? request.businessName() : null,
                            request != null ? request.contactName() : null,
                            request != null ? request.contactEmail() : null,
                            request != null ? request.inviteEmails() : null);
        } catch (IllegalStateException e) {
            // Past the trial the deal holds a committed licence; restarting would replace it.
            log.warn("[procurement] trial start rejected team={}: {}", teamId, e.getMessage());
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
        // After the trial exists, so a rejected invite can never stop it starting.
        if (request != null) {
            procurement.sendTrialInvites(
                    teamId, currentUser(auth).orElse(null), request.inviteEmails());
        }
        return ResponseEntity.ok(toSnapshot(deal, true));
    }

    @POST
    @Path("/trial/extend")
    @RolesAllowed({"**"})
    public ResponseEntity<SnapshotResponse> extendTrial() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        try {
            return ResponseEntity.ok(toSnapshot(procurement.extendTrial(teamId), true));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
    }

    /** Staff grants use the same trial and licence as the customer-facing procurement journey. */
    public record GrantTrialRequest(long teamId, java.time.LocalDateTime endsAt, String reason) {}

    @POST
    @Path("/trial/grant")
    @RolesAllowed({"ROLE_ADMIN"})
    public ResponseEntity<SnapshotResponse> grantTrial(GrantTrialRequest request) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (request.teamId() <= 0) return ResponseEntity.badRequest().build();
        try {
            return ResponseEntity.ok(
                    toSnapshot(
                            procurement.grantTrial(
                                    request.teamId(),
                                    request.endsAt(),
                                    request.reason(),
                                    auth.getName()),
                            true));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().build();
        } catch (IllegalStateException e) {
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
    }

    @POST
    @Path("/quote")
    @RolesAllowed({"**"})
    public ResponseEntity<?> buildQuote(QuoteRequest request) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        try {
            return ResponseEntity.ok(
                    toQuote(
                            procurement.buildQuote(
                                    teamId, request.toConfig(), request.toDetails())));
        } catch (BelowMinimumDealException e) {
            // Named in the body so the builder can say the quote is too small, as opposed to the
            // deal having moved on (below).
            log.warn("[procurement] quote below minimum team={}: {}", teamId, e.getMessage());
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("error", QUOTE_BELOW_MINIMUM));
        } catch (IllegalStateException e) {
            // The deal is already past quoting (e.g. accepted elsewhere). A client error, not a
            // fault.
            log.warn("[procurement] quote rejected team={}: {}", teamId, e.getMessage());
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
    }

    // Issue + accept are Supabase edge functions (they own Stripe): issue-procurement-quote turns a
    // draft into a finalized Stripe Quote; accept-procurement-quote accepts it into a subscription.
    // Both persist their results via SECURITY DEFINER RPCs; the snapshot above reflects them.

    /**
     * Advance an issued quote to the agreement (security) stage, where the buyer reviews + agrees.
     */
    @POST
    @Path("/agreement")
    @RolesAllowed({"**"})
    public ResponseEntity<SnapshotResponse> startAgreement() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        try {
            return ResponseEntity.ok(toSnapshot(procurement.startAgreement(teamId), true));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
    }

    /**
     * The filled Stirling Enterprise Agreement (MSA + Order Form + DPA) for the team's current
     * quote, as markdown, for the buyer to review before signing. 404 when there's no quote yet.
     */
    @GET
    @Path("/agreement/document")
    @RolesAllowed({"**"})
    public ResponseEntity<AgreementDocumentResponse> agreementDocument() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        return procurement
                .agreementDocument(teamId)
                .<ResponseEntity<AgreementDocumentResponse>>map(
                        a ->
                                ResponseEntity.ok(
                                        new AgreementDocumentResponse(
                                                a.docId(),
                                                a.version(),
                                                a.versionLabel(),
                                                a.displayName(),
                                                a.effectiveDate(),
                                                a.status(),
                                                a.markdown())))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /**
     * Record a signed agreement: capture the typed legal name / signatory / title / authority, pin
     * the exact document version + content hash + variable snapshot, and store the rendered PDF
     * (best-effort). The caller then proceeds to accept the quote as before.
     */
    @POST
    @Path("/agreement/sign")
    @RolesAllowed({"**"})
    public ResponseEntity<SignAgreementResponse> signAgreement(SignAgreementRequest request,
            @Context HttpServletRequest http) {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        if (request == null
                || request.signatoryName() == null
                || request.signatoryName().isBlank()
                || !request.authorityConfirmed()) {
            return ResponseEntity.badRequest().build();
        }
        try {
            ProcurementAgreementSignature sig =
                    procurement.signAgreement(
                            teamId,
                            new AgreementSigning(
                                    request.customerLegalName(),
                                    request.signatoryName(),
                                    request.signatoryTitle(),
                                    request.authorityConfirmed()),
                            clientIp(http));
            return ResponseEntity.ok(
                    new SignAgreementResponse(
                            sig.getSignatureId(), sig.getDocumentLabel(), sig.getPdf() != null));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
    }

    /** Download the stored signed-agreement PDF for the team. 404 if none was rendered/stored. */
    @GET
    @Path("/agreement/signature/pdf")
    @RolesAllowed({"**"})
    public ResponseEntity<byte[]> signaturePdf() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        return procurement
                .signedAgreementPdf(teamId)
                .<ResponseEntity<byte[]>>map(
                        pdf ->
                                ResponseEntity.ok()
                                        .header(
                                                HttpHeaders.CONTENT_DISPOSITION,
                                                "attachment;"
                                                        + " filename=\"stirling-enterprise-agreement.pdf\"")
                                        .contentType(MediaType.APPLICATION_PDF)
                                        .body(pdf))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /**
     * Download the current (unsigned) agreement as a PDF — the document shown at the sign step. 404
     * when there's no quote yet or the render runtime is unavailable.
     */
    @GET
    @Path("/agreement/document/pdf")
    @RolesAllowed({"**"})
    public ResponseEntity<byte[]> agreementDocumentPdf() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        return procurement
                .agreementDocumentPdf(teamId)
                .<ResponseEntity<byte[]>>map(
                        pdf ->
                                ResponseEntity.ok()
                                        .header(
                                                HttpHeaders.CONTENT_DISPOSITION,
                                                "attachment;"
                                                        + " filename=\"stirling-enterprise-agreement.pdf\"")
                                        .contentType(MediaType.APPLICATION_PDF)
                                        .body(pdf))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /** Grants access through the verified invoice due date; the payment step remains visible. */
    @POST
    @Path("/provision")
    @RolesAllowed({"ROLE_ADMIN"})
    public ResponseEntity<Void> provision(@NotNull @RestQuery Long teamId,
            ContractPeriod period) {
        try {
            procurement.provisionLicense(teamId, period);
            return ResponseEntity.ok().build();
        } catch (IllegalStateException e) {
            log.warn("[procurement] provision rejected team={}: {}", teamId, e.getMessage());
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
    }

    /**
     * Applies a paid service period. A missing or mismatched agreement returns 409 for retry or
     * operator reconciliation.
     */
    @POST
    @Path("/activate")
    @RolesAllowed({"ROLE_ADMIN"})
    public ResponseEntity<Void> activate(@NotNull @RestQuery Long teamId,
            @NotNull @RestQuery String invoiceId,
            ContractPeriod period) {
        try {
            procurement.markLive(teamId, invoiceId, period);
        } catch (IllegalStateException e) {
            log.info("[procurement] activation rejected team={}: {}", teamId, e.getMessage());
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
        return ResponseEntity.ok().build();
    }

    @POST
    @Path("/end-access")
    @RolesAllowed({"ROLE_ADMIN"})
    public ResponseEntity<Void> endAccess(@NotNull @RestForm Long teamId,
            @NotNull @RestForm String subscriptionId) {
        procurement.endAccess(teamId, subscriptionId);
        return ResponseEntity.ok().build();
    }

    /**
     * Demo/manual stand-in for the {@code invoice.paid} webhook: mark the deal live (issue the
     * annual licence, advance to active). Production go-live runs through {@code /activate}.
     */
    @POST
    @Path("/go-live")
    @RolesAllowed({"**"})
    public ResponseEntity<SnapshotResponse> goLive() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (!config.isDemoControlsEnabled()) return ResponseEntity.notFound().build();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        try {
            return ResponseEntity.ok(toSnapshot(procurement.markLive(teamId), true));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(HttpStatus.CONFLICT).build();
        }
    }

    /** Reset the team's procurement (delete the deal + quotes); returns the empty snapshot. */
    @POST
    @Path("/reset")
    @RolesAllowed({"**"})
    public ResponseEntity<SnapshotResponse> reset() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        if (!config.isDemoControlsEnabled()) return ResponseEntity.notFound().build();
        Long teamId = requireLeader(auth);
        if (teamId == null) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        procurement.resetDeal(teamId);
        return ResponseEntity.ok(emptySnapshot());
    }

    // ---- helpers ------------------------------------------------------------

    /** The authenticated caller; empty when unauthenticated. */
    private Optional<User> currentUser(Authentication auth) {
        try {
            return Optional.of(AuthenticationUtils.getCurrentUser(auth, userRepository));
        } catch (SecurityException e) {
            return Optional.empty();
        }
    }

    /** Team id only when the caller is the team leader; null otherwise (commercial actions). */
    private Long requireLeader(Authentication auth) {
        return currentUser(auth)
                .filter(userTeamResolver::isLeader)
                .flatMap(userTeamResolver::teamId)
                .orElse(null);
    }

    /**
     * Best-effort client IP for the signature record: first X-Forwarded-For hop, else the peer.
     *
     * <p>Informational only. That header is client-set, so {@code signer_ip} is spoofable and is
     * not evidence of where a signature came from — the document hash and version are what make the
     * record trustworthy. Treat the address as a hint, never as proof.
     */
    private static String clientIp(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            return forwarded.split(",")[0].trim();
        }
        return request.getRemoteAddr();
    }

    /**
     * Build the snapshot for a deal. {@code includeLicenseKey} is true only for the team leader; a
     * member sees {@code licensed} but not the key itself (see {@link #snapshot}). Mutation
     * endpoints are leader-gated, so they always pass true.
     */
    private SnapshotResponse toSnapshot(ProcurementDeal deal, boolean includeLicenseKey) {
        List<ProcurementQuote> quotes = procurement.quotesForDeal(deal.getDealId());
        QuoteResponse latest = quotes.stream().findFirst().map(this::toQuote).orElse(null);
        return new SnapshotResponse(
                deal.getDealId(),
                deal.getStage(),
                deal.getDeployment(),
                deal.getSeats(),
                str(deal.getTrialStartedAt()),
                str(deal.getTrialEndsAt()),
                deal.getTrialExtensionsUsed(),
                deal.getLicenseRef() != null,
                includeLicenseKey ? deal.getLicenseRef() : null,
                procurement.signedAgreementLabel(deal.getDealId()).orElse(null),
                deal.getBusinessName(),
                deal.getContactName(),
                deal.getContactEmail(),
                latest,
                config.getMinAnnualNetMinor(),
                procurement.entitledDeployment(deal, quotes),
                pricing.rates(),
                config.getMaxTrialExtensions());
    }

    private QuoteResponse toQuote(ProcurementQuote q) {
        return new QuoteResponse(
                q.getQuoteId(),
                q.getQuoteNumber(),
                q.getStatus(),
                q.getCurrency(),
                q.getAnnualNetMinor(),
                q.getTcvMinor(),
                // Prefer the renewal locked at quote time; fall back to a live projection for
                // quotes
                // priced before the column existed.
                q.getRenewalAnnualMinor() > 0
                        ? q.getRenewalAnnualMinor()
                        : pricing.renewalAnnualMinor(q.getAnnualNetMinor()),
                pricing.cpiRatePct(),
                parseLineItems(q.getLineItemsJson()),
                q.getValidUntil() == null ? null : q.getValidUntil().toString(),
                q.getStripeQuoteId(),
                q.getStripeInvoiceUrl(),
                q.getStripeInvoicePdf(),
                new QuoteConfigEcho(
                        q.getVolume(),
                        q.getSeats() == null ? 0 : q.getSeats(),
                        q.getIntensity(),
                        q.getSizeMult(),
                        q.getDeployment(),
                        q.getTermYears(),
                        q.getServiceLevel(),
                        q.isIndemnification(),
                        q.isTraining(),
                        q.isQbr(),
                        q.getCurrency(),
                        q.getBusinessName(),
                        q.getContactName(),
                        q.getContactEmail(),
                        q.getAddressLine1(),
                        q.getAddressLine2(),
                        q.getCity(),
                        q.getRegion(),
                        q.getPostalCode(),
                        q.getPoNumber(),
                        q.getTaxId()));
    }

    private List<QuoteLineItem> parseLineItems(String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            return OBJECT_MAPPER.readValue(
                    json,
                    OBJECT_MAPPER
                            .getTypeFactory()
                            .constructCollectionType(List.class, QuoteLineItem.class));
        } catch (Exception e) {
            log.warn("[procurement] failed to parse line items", e);
            return List.of();
        }
    }

    private static String str(Object o) {
        return o == null ? null : o.toString();
    }
}
