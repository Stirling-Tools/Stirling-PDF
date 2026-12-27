import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import OnboardingSlideShell, {
  ShellHero,
  type ShellButton,
} from "@editor/components/onboarding/OnboardingSlideShell";
import { SetupWizard } from "@editor/components/SetupWizard";
import WelcomeSlide from "@editor/components/onboarding/slides/WelcomeSlide";

interface DesktopWelcomeFlowProps {
  /** Whether the sign-in slide follows the welcome slide. */
  needsSignIn: boolean;
  /** Whether the user's company provides the app. */
  managed?: boolean;
  /** Opens on the sign-in slide, for someone who has already seen the welcome. */
  skipWelcome?: boolean;
  /** Called when the user moves on from the welcome slide to sign in. */
  onWelcomeSeen?: () => void;
  onComplete: () => void;
  /** Leaves the last slide without signing in. Omit when sign-in is mandatory. */
  onDecline?: () => void;
}

/** The welcome and sign-in slides, shared by first launch and mandatory company sign-in. */
export function DesktopWelcomeFlow({
  needsSignIn,
  managed = false,
  skipWelcome = false,
  onWelcomeSeen,
  onComplete,
  onDecline,
}: DesktopWelcomeFlowProps) {
  const { t } = useTranslation();
  // Read once: the caller stops needing the welcome as soon as the user moves past it.
  const [showsWelcome] = useState(!skipWelcome);
  const [isWelcome, setIsWelcome] = useState(showsWelcome);

  // Called as a data factory (not rendered as a component) — memoised so it isn't
  // reconstructed on every render while the modal is open.
  const welcomeSlide = useMemo(() => WelcomeSlide({ managed }), [managed]);

  const toSignIn = () => {
    onWelcomeSeen?.();
    setIsWelcome(false);
  };

  // Sign-in draws its own actions inside SetupWizard, so the shell footer stays empty
  // rather than offering a second, competing way forward.
  const buttons: ShellButton[] = isWelcome
    ? [
        {
          key: "welcome-next",
          label: needsSignIn
            ? t("onboarding.buttons.next", "Next →")
            : t("onboarding.buttons.getStarted", "Get started"),
          primary: true,
          action: "next",
        },
      ]
    : [];

  return (
    <OnboardingSlideShell
      opened
      // Sign-in draws its own logo and heading, so the shell adds only chrome: a hero
      // and a second title would just push the form down the card.
      hero={isWelcome ? <ShellHero appIcon /> : undefined}
      slideKey={isWelcome ? "desktop-welcome" : "desktop-sign-in"}
      title={isWelcome ? welcomeSlide.title : undefined}
      body={
        isWelcome ? (
          welcomeSlide.body
        ) : (
          // No onClose: that prop draws the wizard's own close button, and the card
          // already has one. SignInModal still passes it, being the only way out there.
          <SetupWizard noLayout onComplete={onComplete} />
        )
      }
      stepIndex={isWelcome || !showsWelcome ? 0 : 1}
      stepCount={needsSignIn && showsWelcome ? 2 : 1}
      buttons={buttons}
      onAction={() => (needsSignIn ? toSignIn() : onComplete())}
      // Neither slide can be dismissed: the header control moves the user through the
      // flow rather than out of it, and Escape does nothing.
      allowDismiss={false}
      // Mandatory sign-in has nothing behind it, and the window must stay closable.
      overlay={!!onDecline}
      headerControl={isWelcome || onDecline ? "forward" : "close"}
      // The welcome slide advances rather than closes: skipping the account step strands
      // the user. With no account step to reach, it simply ends.
      onClose={() => (isWelcome && needsSignIn ? toSignIn() : onDecline?.())}
    />
  );
}
