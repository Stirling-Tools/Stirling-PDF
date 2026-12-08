package stirling.software.saas.payg.api;

import stirling.software.proprietary.data.ReadOnlyTransactional;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import stirling.software.common.annotations.api.HiddenApi;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

import stirling.software.common.web.HttpStatus;
import stirling.software.common.web.ResponseEntity;
import stirling.software.common.security.Authentication;
import jakarta.transaction.Transactional;


import lombok.extern.slf4j.Slf4j;

import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.User;
import stirling.software.saas.payg.policy.PaygTeamExtensions;
import stirling.software.saas.payg.repository.PaygTeamExtensionsRepository;
import stirling.software.saas.payg.stripe.StripeCustomerDetailsDao;
import stirling.software.saas.security.UserTeamResolver;
import stirling.software.saas.util.AuthenticationUtils;

/**
 * {@code GET /api/v1/payg/billing-details}: who the team is billed to and where its invoices go.
 * The team is resolved from the authenticated principal, never from the request, as {@link
 * PaygPaymentMethodController} and {@link PaygInvoicesController} also do.
 *
 * <p>Read-only by design; Stripe's hosted portal is the one writer. Each subscription's renewal
 * date is independent of the wallet's usage and free-grant window.
 *
 * <p>No team, no {@code stripe_customer_id}, or a customer absent from the mirror all degrade to
 * {@code 200 present=false}, so the section loses rows rather than failing the page.
 */
@Slf4j
@HiddenApi

@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/payg")
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
public class PaygBillingDetailsController {

    /** {@code present=false} carries no detail fields; either field may be null when present. */
    public record BillingDetailsResponse(
            boolean present,
            String companyName,
            String invoiceEmail,
            List<StripeCustomerDetailsDao.UpcomingInvoice> upcomingInvoices) {
        static BillingDetailsResponse absent() {
            return new BillingDetailsResponse(false, null, null, List.of());
        }
    }

    private final StripeCustomerDetailsDao customerDetailsDao;
    private final PaygTeamExtensionsRepository extRepo;
    private final UserTeamResolver userTeamResolver;
    private final UserRepository userRepository;

    public PaygBillingDetailsController(
            StripeCustomerDetailsDao customerDetailsDao,
            PaygTeamExtensionsRepository extRepo,
            UserTeamResolver userTeamResolver,
            UserRepository userRepository) {
        this.customerDetailsDao = Objects.requireNonNull(customerDetailsDao, "customerDetailsDao");
        this.extRepo = Objects.requireNonNull(extRepo, "extRepo");
        this.userTeamResolver = Objects.requireNonNull(userTeamResolver, "userTeamResolver");
        this.userRepository = Objects.requireNonNull(userRepository, "userRepository");
    }

    @GET
    @Path("/billing-details")
    @RolesAllowed({"**"})
    @ReadOnlyTransactional
    public ResponseEntity<BillingDetailsResponse> get() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        User user;
        try {
            user = AuthenticationUtils.getCurrentUser(auth, userRepository);
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        Optional<Long> resolvedTeam = userTeamResolver.teamId(user);
        if (resolvedTeam.isEmpty()) {
            return ResponseEntity.ok(BillingDetailsResponse.absent());
        }

        Optional<PaygTeamExtensions> ext = extRepo.findById(resolvedTeam.get());
        if (ext.isEmpty() || ext.get().getStripeCustomerId() == null) {
            return ResponseEntity.ok(BillingDetailsResponse.absent());
        }

        return ResponseEntity.ok(
                customerDetailsDao
                        .findDetails(ext.get().getStripeCustomerId())
                        .map(
                                d ->
                                        new BillingDetailsResponse(
                                                true,
                                                d.companyName(),
                                                d.invoiceEmail(),
                                                customerDetailsDao.findUpcomingInvoices(
                                                        ext.get().getStripeCustomerId())))
                        .orElseGet(BillingDetailsResponse::absent));
    }
}
