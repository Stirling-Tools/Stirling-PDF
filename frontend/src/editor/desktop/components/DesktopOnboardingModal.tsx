import { useEffect, useState } from "react";
import { authService } from "@editor/services/authService";
import { DesktopWelcomeFlow } from "@editor/components/DesktopWelcomeFlow";
import { ONBOARDING_KEY } from "@editor/constants/onboardingKeys";
import { connectionModeService } from "@editor/services/connectionModeService";
import { ClassificationDemoModal } from "@editor/components/onboarding/classificationDemo/ClassificationDemoModal";
import { useBypassOnboarding } from "@editor/components/onboarding/useBypassOnboarding";
import { useOfflineLicensed } from "@editor/hooks/useOfflineLicensed";
import { usePoliciesEnabled } from "@editor/components/policies/usePoliciesEnabled";

/** Separate from ONBOARDING_KEY so installs that predate the trick still get it once. */
const CLASSIFICATION_DEMO_KEY = "stirling-desktop-classification-demo-seen";

/** Desktop onboarding: welcome → sign-in → the classification demo, replacing the core flow
 *  aimed at server admins. Uses the shared shell, as every other onboarding does. */
export function DesktopOnboardingModal() {
  const bypassOnboarding = useBypassOnboarding();
  const automationEnabled = usePoliciesEnabled();
  const [visible, setVisible] = useState(
    () => !localStorage.getItem(ONBOARDING_KEY),
  );
  // The classification demo follows the welcome flow. Someone who onboarded before it existed has
  // no welcome flow left to follow, so they start here.
  const [classificationDemo, setClassificationDemo] = useState(
    () =>
      !localStorage.getItem(CLASSIFICATION_DEMO_KEY) &&
      !!localStorage.getItem(ONBOARDING_KEY),
  );

  // Null until known. A key bump re-runs this for people already signed in, and
  // dismissing the sign-in slide drops them to local mode — a copy change must not.
  const [signedOut, setSignedOut] = useState<boolean | null>(null);
  const offlineLicensed = useOfflineLicensed();
  const needsSignIn = offlineLicensed ? false : signedOut;

  useEffect(() => {
    let cancelled = false;
    void authService
      .isAuthenticated()
      .then((authed) => {
        if (!cancelled) setSignedOut(!authed);
      })
      .catch(() => {
        // Unknown session: offer sign-in rather than assume one exists.
        if (!cancelled) setSignedOut(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const finish = () => {
    localStorage.setItem(ONBOARDING_KEY, "true");
    setVisible(false);
    setClassificationDemo(!localStorage.getItem(CLASSIFICATION_DEMO_KEY));
  };

  const dismissFinal = () => {
    finish();
    // Only for someone offered sign-in who declined: they have no server connection.
    // Doing this to an authenticated user would sign them out of SaaS.
    if (needsSignIn) {
      connectionModeService.switchToLocal().catch(console.error);
    }
  };

  if (bypassOnboarding) return null;

  if (!visible) {
    // Accepting the offer hands the workbench canvas to the sweep, which outlives this
    // modal — the session store owns it from there, so nothing else needs to stay mounted.
    return classificationDemo && automationEnabled ? (
      <ClassificationDemoModal
        opened
        onClose={() => {
          localStorage.setItem(CLASSIFICATION_DEMO_KEY, "true");
          setClassificationDemo(false);
        }}
      />
    ) : null;
  }

  // Held back until the session is known: rendering first would flash "Step 1 of 2" and
  // then drop to one step for an already-signed-in user.
  if (needsSignIn === null) return null;

  return (
    <DesktopWelcomeFlow
      needsSignIn={needsSignIn}
      // No reload: AppProviders remounts on mode change, avoiding the WebView2 freeze
      // window.location.reload() causes during a backgrounded OAuth flow.
      onComplete={finish}
      onDecline={dismissFinal}
    />
  );
}
