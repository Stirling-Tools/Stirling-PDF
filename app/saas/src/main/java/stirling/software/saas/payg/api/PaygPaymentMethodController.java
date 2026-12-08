package stirling.software.saas.payg.api;

import stirling.software.proprietary.data.ReadOnlyTransactional;

import io.quarkus.arc.properties.IfBuildProperty;
import jakarta.annotation.security.RolesAllowed;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import stirling.software.common.annotations.api.HiddenApi;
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
import stirling.software.saas.payg.stripe.StripePaymentMethodDao;
import stirling.software.saas.security.UserTeamResolver;
import stirling.software.saas.util.AuthenticationUtils;

/**
 * Read-only default-payment-method surface for the subscribed billing page.
 *
 * <p>{@code GET /api/v1/payg/payment-method} returns the team's default card (brand / last4 /
 * expiry), sourced from {@code stripe.payment_methods} (Sync Engine mirror). The caller's team is
 * resolved from the authenticated principal — never trusted from the request — exactly as {@link
 * PaygInvoicesController} does.
 *
 * <p>Defensive: no team, no {@code stripe_customer_id} (free / pre-checkout), or the card simply
 * not in the mirror all degrade to {@code 200 present=false} rather than an error. Card edits never
 * happen here; the portal deep-links to Stripe's hosted customer portal for that.
 */
@Slf4j
@HiddenApi

@stirling.software.common.annotations.HttpEndpoint
@Path("/api/v1/payg")
@IfBuildProperty(name = "stirling.flavor", stringValue = "saas")
public class PaygPaymentMethodController {

    /** Trimmed default-card shape. {@code present=false} carries no card fields. */
    public record PaymentMethodResponse(
            boolean present, String brand, String last4, Integer expMonth, Integer expYear) {
        static PaymentMethodResponse absent() {
            return new PaymentMethodResponse(false, null, null, null, null);
        }
    }

    private final StripePaymentMethodDao paymentMethodDao;
    private final PaygTeamExtensionsRepository extRepo;
    private final UserTeamResolver userTeamResolver;
    private final UserRepository userRepository;

    public PaygPaymentMethodController(
            StripePaymentMethodDao paymentMethodDao,
            PaygTeamExtensionsRepository extRepo,
            UserTeamResolver userTeamResolver,
            UserRepository userRepository) {
        this.paymentMethodDao = Objects.requireNonNull(paymentMethodDao, "paymentMethodDao");
        this.extRepo = Objects.requireNonNull(extRepo, "extRepo");
        this.userTeamResolver = Objects.requireNonNull(userTeamResolver, "userTeamResolver");
        this.userRepository = Objects.requireNonNull(userRepository, "userRepository");
    }

    @GET
    @Path("/payment-method")
    @RolesAllowed({"**"})
    @ReadOnlyTransactional
    public ResponseEntity<PaymentMethodResponse> get() {
        Authentication auth = stirling.software.common.security.SecurityContextHolder.currentAuthentication();
        User user;
        try {
            user = AuthenticationUtils.getCurrentUser(auth, userRepository);
        } catch (SecurityException e) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        Optional<Long> resolvedTeam = userTeamResolver.teamId(user);
        if (resolvedTeam.isEmpty()) {
            return ResponseEntity.ok(PaymentMethodResponse.absent());
        }
        Long teamId = resolvedTeam.get();

        Optional<PaygTeamExtensions> ext = extRepo.findById(teamId);
        if (ext.isEmpty() || ext.get().getStripeCustomerId() == null) {
            return ResponseEntity.ok(PaymentMethodResponse.absent());
        }

        return ResponseEntity.ok(
                paymentMethodDao
                        .findDefaultCard(ext.get().getStripeCustomerId())
                        .map(
                                c ->
                                        new PaymentMethodResponse(
                                                true,
                                                c.brand(),
                                                c.last4(),
                                                c.expMonth(),
                                                c.expYear()))
                        .orElseGet(PaymentMethodResponse::absent));
    }
}
