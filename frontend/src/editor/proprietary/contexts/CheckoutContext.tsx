import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  lazy,
  Suspense,
  ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type {
  PlanTierGroup,
  LicenseInfo,
  PlanTier,
} from "@editor/services/licenseService";

const StripeCheckout = lazy(() =>
  import("@editor/components/shared/stripeCheckout").then((m) => ({
    default: m.StripeCheckout,
  })),
);
import { alert } from "@editor/components/toast";
import { useLicense } from "@editor/contexts/LicenseContext";
import { getPreferredCurrency } from "@editor/utils/currencyDetection";
import type { TeamCheckoutCapacity } from "@editor/services/serverPlanCheckout";
import {
  usePlanFeatures,
  usePlanHighlights,
} from "@editor/constants/planConstants";

export interface CheckoutOptions {
  /** Resolves the linked customer's currency using the caller's billing session. */
  resolveCurrency?: (preferredCurrency: string) => Promise<{
    currency: string;
    currencyLocked: boolean;
  }>;
  minimumSeats?: number; // Override calculated seats for enterprise
  currency?: string; // Explicit display currency; checkout localization is handled by Stripe
  onSuccess?: (sessionId: string) => void; // Callback after successful payment
  onError?: (error: string) => void; // Callback on error
  /** Put the period and capacity choices on one page rather than walking them separately. */
  combinedChoose?: boolean;
  /** Users the current plan covers. Its presence is what makes this "add capacity", not a first
   * upgrade, so the capacity step states the delta. */
  currentLimit?: number | null;
  /** Present only for a self-hosted server above its actual allowance. */
  capacityNotice?: { users: number; limit: number };
  /** Where a buyer above the self-serve maximum is sent. */
  onContactSales?: () => void;
  /** Runs when the checkout is dismissed, so a caller can move on from it once the buyer has paid. */
  onClose?: (paid: boolean) => void;
}

interface CheckoutContextValue {
  openCheckout: (
    tier: "server" | "enterprise",
    options?: CheckoutOptions,
  ) => Promise<void>;
  closeCheckout: () => void;
  isOpen: boolean;
  isLoading: boolean;
}

const CheckoutContext = createContext<CheckoutContextValue | undefined>(
  undefined,
);

interface CheckoutProviderProps {
  children: ReactNode;
  defaultCurrency?: string;
}

export const CheckoutProvider: React.FC<CheckoutProviderProps> = ({
  children,
  defaultCurrency,
}) => {
  const { t } = useTranslation();
  const { refetchLicense } = useLicense();
  const planFeatures = usePlanFeatures();
  const planHighlights = usePlanHighlights();
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedPlanGroup, setSelectedPlanGroup] =
    useState<PlanTierGroup | null>(null);
  const [minimumSeats, setMinimumSeats] = useState<number>(1);
  const [capacity, setCapacity] = useState<TeamCheckoutCapacity>();
  const [currentCurrency, setCurrentCurrency] = useState(() => {
    return defaultCurrency || getPreferredCurrency();
  });
  const [currentOptions, setCurrentOptions] = useState<CheckoutOptions>({});
  const [hostedCheckoutSuccess, setHostedCheckoutSuccess] = useState<{
    isUpgrade: boolean;
    licenseKey?: string;
  } | null>(null);

  // Lazy-loaded plans state (no fetch on mount)
  const [plans, setPlans] = useState<PlanTier[]>([]);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const openingCheckout = useRef(false);
  const paid = useRef(false);

  // Lazy fetch plans only when needed
  const fetchPlansIfNeeded = useCallback(
    async (
      currency: string,
      currencyLocked = false,
      tier?: "server" | "enterprise",
    ) => {
      try {
        const { default: licenseService } =
          await import("@editor/services/licenseService");
        const response = await licenseService.getPlans(
          planFeatures,
          planHighlights,
          currency,
          currencyLocked,
          tier,
        );
        setPlans(response.plans);
        setPlansLoaded(true);
        return response.plans;
      } catch (error) {
        console.error("Failed to fetch plans:", error);
        setPlansLoaded(false);
        return [];
      }
    },
    [planFeatures, planHighlights],
  );

  const refetchPlans = useCallback(() => {
    setPlansLoaded(false); // Force refetch
    return fetchPlansIfNeeded(currentCurrency);
  }, [currentCurrency, fetchPlansIfNeeded]);

  // Handle return from hosted Stripe checkout
  useEffect(() => {
    const handleCheckoutReturn = async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const paymentStatus = urlParams.get("payment_status");
      const sessionId = urlParams.get("session_id");

      if (paymentStatus === "success" && sessionId) {
        console.log("Payment successful via hosted checkout:", sessionId);
        const [{ default: licenseService }, checkoutUtils] = await Promise.all([
          import("@editor/services/licenseService"),
          import("@editor/utils/licenseCheckoutUtils"),
        ]);

        // Clear URL parameters
        window.history.replaceState({}, "", window.location.pathname);

        if (urlParams.get("checkout_kind") === "team") {
          const result = await checkoutUtils.pollTeamCheckout(
            sessionId,
            Number(urlParams.get("team_quantity")) || 1,
          );
          await refetchLicense();
          refetchPlans();
          window.dispatchEvent(new Event("stirling:billing-updated"));
          alert({
            alertType: result.success ? "success" : "warning",
            title: result.scheduledAt
              ? t(
                  "payment.teamScheduled",
                  "Your Team change is scheduled for {{date}}. Your current capacity stays active until then.",
                  {
                    date: new Date(
                      result.scheduledAt * 1000,
                    ).toLocaleDateString(),
                  },
                )
              : result.success
                ? t("payment.teamActivated", "Your Team capacity is active")
                : t(
                    "payment.teamPending",
                    "Your Team purchase is still processing. Refresh this page shortly.",
                  ),
          });
          return;
        }

        // Fetch current license info to determine upgrade vs new
        let licenseInfo: LicenseInfo | null = null;
        try {
          licenseInfo = await licenseService.getLicenseInfo();
        } catch (err) {
          console.warn("Could not fetch license info:", err);
        }

        // Always resync, whichever branch follows. A cloud Team purchase mints no licence key,
        // so the upgrade branch never runs for one and the new-subscription branch polls for a key
        // that will not arrive. This is what moves the tier in seconds: it drops the cached
        // entitlement and re-reads the linked team's plan, instead of leaving the purchase to be
        // noticed on the next daily sync.
        const activation = await checkoutUtils.resyncExistingLicense();

        // Check if this is an upgrade or new subscription
        // Only treat as upgrade if there's a valid PRO/ENTERPRISE license (not NORMAL/free tier)
        if (licenseInfo?.licenseType && licenseInfo.licenseType !== "NORMAL") {
          console.log("Upgrade detected - resyncing existing license");

          if (activation.success) {
            console.log(
              "License synced successfully, refreshing license context",
            );

            // Ensure plans are loaded before using them
            if (!plansLoaded) {
              await fetchPlansIfNeeded(currentCurrency);
            }

            // Refresh global license context
            await refetchLicense();
            await refetchPlans();

            // Determine tier from license type
            const tier =
              activation.licenseType === "ENTERPRISE" ? "enterprise" : "server";
            const planGroups = licenseService.groupPlansByTier(plans);
            const planGroup = planGroups.find((pg) => pg.tier === tier);

            if (planGroup) {
              // Reopen modal to show success
              setSelectedPlanGroup(planGroup);
              setHostedCheckoutSuccess({ isUpgrade: true });
              setIsOpen(true);
            } else {
              // Fallback to toast if plan group not found
              alert({
                alertType: "success",
                title: t("payment.upgradeSuccess"),
              });
            }
          } else {
            console.error(
              "Failed to sync license after upgrade:",
              activation.error,
            );
            alert({
              alertType: "error",
              title: t("payment.syncError"),
            });
          }
        } else {
          // NEW SUBSCRIPTION: Poll for license key
          console.log("New subscription - polling for license key");

          try {
            const installationId = await licenseService.getInstallationId();
            console.log(
              "Polling for license key with installation ID:",
              installationId,
            );

            // Use shared polling utility
            const result =
              await checkoutUtils.pollLicenseKeyWithBackoff(installationId);

            if (result.success && result.licenseKey) {
              // Activate the license key
              const activation = await checkoutUtils.activateLicenseKey(
                result.licenseKey,
              );

              if (activation.success) {
                console.log(`License key activated: ${activation.licenseType}`);

                // Ensure plans are loaded before using them
                if (!plansLoaded) {
                  await fetchPlansIfNeeded(currentCurrency);
                }

                // Refresh global license context
                await refetchLicense();
                await refetchPlans();

                // Determine tier from license type
                const tier =
                  activation.licenseType === "ENTERPRISE"
                    ? "enterprise"
                    : "server";
                const planGroups = licenseService.groupPlansByTier(plans);
                const planGroup = planGroups.find((pg) => pg.tier === tier);

                if (planGroup) {
                  // Reopen modal to show success with license key
                  setSelectedPlanGroup(planGroup);
                  setHostedCheckoutSuccess({
                    isUpgrade: false,
                    licenseKey: result.licenseKey,
                  });
                  setIsOpen(true);
                } else {
                  // Fallback to toast if plan group not found
                  alert({
                    alertType: "success",
                    title: t("payment.licenseActivated"),
                  });
                }
              } else {
                console.error("Failed to save license key:", activation.error);
                alert({
                  alertType: "error",
                  title: t("payment.licenseSaveError"),
                });
              }
            } else if (result.timedOut) {
              console.warn("License key polling timed out");
              alert({
                alertType: "warning",
                title: t("payment.licenseDelayed"),
              });
            } else {
              console.error("License key polling failed:", result.error);
              alert({
                alertType: "error",
                title: t("payment.licensePollingError"),
              });
            }
          } catch (error) {
            console.error("Failed to poll for license key:", error);
            alert({
              alertType: "error",
              title: t("payment.licenseRetrievalError"),
            });
          }
        }
      } else if (paymentStatus === "canceled") {
        console.log("Payment canceled by user");

        // Clear URL parameters
        window.history.replaceState({}, "", window.location.pathname);

        alert({
          alertType: "warning",
          title: t("payment.paymentCanceled"),
        });
      }
    };

    handleCheckoutReturn();
  }, [
    t,
    refetchPlans,
    refetchLicense,
    plans,
    fetchPlansIfNeeded,
    plansLoaded,
    currentCurrency,
  ]);

  const openCheckout = useCallback(
    async (tier: "server" | "enterprise", options: CheckoutOptions = {}) => {
      if (openingCheckout.current) return;
      openingCheckout.current = true;
      try {
        setIsLoading(true);

        // Avoid a static import: it would pull the Supabase SDK onto the startup
        // path of every build, including installs that never reach checkout.
        const { isSupabaseConfigured } =
          await import("@editor/services/supabaseClient");
        if (!isSupabaseConfigured) {
          throw new Error(
            "Checkout is not available. Supabase is not configured.",
          );
        }
        const [
          { default: licenseService, mapLicenseToTier },
          { userManagementService },
          { getTeamCheckoutCapacity },
        ] = await Promise.all([
          import("@editor/services/licenseService"),
          import("@editor/services/userManagementService"),
          import("@editor/services/serverPlanCheckout"),
        ]);

        const preferredCurrency =
          options.currency || defaultCurrency || getPreferredCurrency();
        const pricing = await options.resolveCurrency?.(preferredCurrency);
        const currency = pricing?.currency ?? preferredCurrency;
        if (currency !== currentCurrency) {
          setCurrentCurrency(currency);
        }

        const availablePlans = await fetchPlansIfNeeded(
          currency,
          pricing?.currencyLocked,
          tier,
        );

        // Fetch license info and user data for seat calculations
        let licenseInfo: LicenseInfo | null = null;
        let totalUsers = 0;

        try {
          if (tier === "enterprise" && !options.minimumSeats) {
            const [licenseData, userData] = await Promise.all([
              licenseService.getLicenseInfo(),
              userManagementService.getUsers(),
            ]);

            licenseInfo = licenseData;
            totalUsers = userData.totalUsers || 0;
          }
        } catch (err) {
          console.warn(
            "Could not fetch license/user info, proceeding with defaults:",
            err,
          );
        }

        // Calculate minimum seats for enterprise upgrades
        let calculatedMinSeats = options.minimumSeats || 1;

        if (tier === "enterprise" && !options.minimumSeats) {
          const currentTier = mapLicenseToTier(licenseInfo);

          if (currentTier === "server" || currentTier === "free") {
            // Upgrading from Server (unlimited) to Enterprise (per-seat)
            // Use current total user count as minimum
            calculatedMinSeats = Math.max(totalUsers, 1);
            console.log(
              `Setting minimum seats from server user count: ${calculatedMinSeats}`,
            );
          } else if (currentTier === "enterprise") {
            // Upgrading within Enterprise (e.g., monthly to yearly)
            // Use current licensed seat count as minimum
            calculatedMinSeats = Math.max(licenseInfo?.maxUsers || 1, 1);
            console.log(
              `Setting minimum seats from current license: ${calculatedMinSeats}`,
            );
          }
        }

        // Find the plan group for the requested tier
        const planGroups = licenseService.groupPlansByTier(availablePlans);
        const planGroup = planGroups.find((pg) => pg.tier === tier);

        if (!planGroup) {
          throw new Error(`No ${tier} plan available`);
        }

        const teamCapacity =
          tier === "server" ? await getTeamCheckoutCapacity() : undefined;
        setCapacity(teamCapacity);

        // Store options for callbacks
        paid.current = false;
        setCurrentOptions(options);
        setMinimumSeats(calculatedMinSeats);
        if (teamCapacity?.interval) {
          const period =
            teamCapacity.interval === "month" ? "monthly" : "yearly";
          if (!planGroup[period])
            throw new Error(
              "The current billing period has no available Team price",
            );
          setSelectedPlanGroup({
            ...planGroup,
            monthly: period === "monthly" ? planGroup.monthly : null,
            yearly: period === "yearly" ? planGroup.yearly : null,
          });
        } else {
          setSelectedPlanGroup(planGroup);
        }
        setIsOpen(true);
      } catch (err) {
        const errorMessage =
          err instanceof Error ? err.message : "Failed to open checkout";
        console.error("Error opening checkout:", errorMessage);
        alert({ alertType: "error", title: errorMessage });
        options.onError?.(errorMessage);
      } finally {
        openingCheckout.current = false;
        setIsLoading(false);
      }
    },
    [currentCurrency, defaultCurrency, fetchPlansIfNeeded],
  );

  const closeCheckout = useCallback(() => {
    currentOptions.onClose?.(paid.current);
    setIsOpen(false);
    setSelectedPlanGroup(null);
    setCurrentOptions({});
    setHostedCheckoutSuccess(null);

    // Refetch plans and license after modal closes to update subscription display
    refetchPlans();
    refetchLicense();
  }, [currentOptions, refetchPlans, refetchLicense]);

  const handlePaymentSuccess = useCallback(
    (sessionId: string) => {
      console.log("Payment successful, session:", sessionId);
      paid.current = true;
      currentOptions.onSuccess?.(sessionId);
      // Don't close modal - let user view license key and close manually
    },
    [currentOptions],
  );

  const handlePaymentError = useCallback(
    (error: string) => {
      console.error("Payment error:", error);
      currentOptions.onError?.(error);
    },
    [currentOptions],
  );

  const handleLicenseActivated = useCallback(
    (licenseInfo: {
      licenseType: string;
      enabled: boolean;
      maxUsers: number;
      hasKey: boolean;
    }) => {
      console.log("License activated:", licenseInfo);
      // Could expose this via context if needed
    },
    [],
  );

  const contextValue: CheckoutContextValue = {
    openCheckout,
    closeCheckout,
    isOpen,
    isLoading,
  };

  return (
    <CheckoutContext.Provider value={contextValue}>
      {children}

      {/* Global Checkout Modal */}
      {selectedPlanGroup && (
        <Suspense fallback={null}>
          <StripeCheckout
            opened={isOpen}
            onClose={closeCheckout}
            planGroup={selectedPlanGroup}
            capacity={capacity}
            minimumSeats={minimumSeats}
            combinedChoose={currentOptions.combinedChoose}
            currentLimit={currentOptions.currentLimit ?? null}
            capacityNotice={currentOptions.capacityNotice}
            onContactSales={
              currentOptions.onContactSales &&
              (() => {
                // Enterprise is its own flow, so the checkout steps aside.
                const contactSales = currentOptions.onContactSales;
                closeCheckout();
                contactSales?.();
              })
            }
            onSuccess={handlePaymentSuccess}
            onError={handlePaymentError}
            onLicenseActivated={handleLicenseActivated}
            hostedCheckoutSuccess={hostedCheckoutSuccess}
          />
        </Suspense>
      )}
    </CheckoutContext.Provider>
  );
};

/**
 * The checkout, or null where no provider is mounted. A build may mount none, and a hard {@link
 * useCheckout} would turn that into a blank page instead of a missing door.
 */
export const useCheckoutOptional = (): CheckoutContextValue | null => {
  return useContext(CheckoutContext) ?? null;
};

export const useCheckout = (): CheckoutContextValue => {
  const context = useContext(CheckoutContext);
  if (!context) {
    throw new Error("useCheckout must be used within CheckoutProvider");
  }
  return context;
};
