import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useCallback,
  useState,
  useRef,
} from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { PORTAL_BASENAME } from "@editor/routes/portalBasename";
import { TEAM_CHECKOUT_PATH } from "@editor/routes/teamCheckoutLink";
import { isAuthRoute } from "@editor/constants/routes";
import { dispatchTourState } from "@editor/constants/events";
import { useOnboardingOrchestrator } from "@editor/components/onboarding/orchestrator/useOnboardingOrchestrator";
import { useBypassOnboarding } from "@editor/components/onboarding/useBypassOnboarding";
import type {
  AdvanceArgs,
  CloseArgs,
} from "@editor/components/onboarding/OnboardingTour";
import {
  useServerLicenseRequest,
  useTourRequest,
} from "@editor/components/onboarding/useOnboardingEffects";
import { useOnboardingDownload } from "@editor/components/onboarding/useOnboardingDownload";
import type { ButtonAction } from "@editor/components/onboarding/onboardingFlowConfig";
import { useTourOrchestration } from "@editor/contexts/TourOrchestrationContext";
import { useAdminTourOrchestration } from "@editor/contexts/AdminTourOrchestrationContext";
import { useServerExperience } from "@editor/hooks/useServerExperience";

const OnboardingTourHost = lazy(
  () => import("@editor/components/onboarding/OnboardingTourHost"),
);
const OnboardingActiveSlide = lazy(
  () => import("@editor/components/onboarding/OnboardingActiveSlide"),
);
const ToolPanelModePrompt = lazy(
  () => import("@editor/components/tools/ToolPanelModePrompt"),
);

export default function Onboarding() {
  const navigate = useNavigate();
  const location = useLocation();
  const bypassOnboarding = useBypassOnboarding();
  const { state, actions } = useOnboardingOrchestrator();
  const serverExperience = useServerExperience();
  const onAuthRoute = isAuthRoute(location.pathname);
  const { currentStep, isActive, isLoading, runtimeState, activeFlow } = state;

  const { osInfo, osOptions, setSelectedDownloadUrl, handleDownloadSelected } =
    useOnboardingDownload();
  const { showLicenseSlide, closeLicenseSlide } = useServerLicenseRequest();
  const {
    tourRequested: externalTourRequested,
    requestedTourType,
    clearTourRequest,
  } = useTourRequest();
  const handleRoleSelect = useCallback(
    (role: "admin" | "user" | null) => {
      actions.updateRuntimeState({ selectedRole: role });
      serverExperience.setSelfReportedAdmin(role === "admin");
    },
    [actions, serverExperience],
  );

  const handleButtonAction = useCallback(
    async (action: ButtonAction) => {
      switch (action) {
        case "next":
        case "complete-close":
          actions.complete();
          break;
        case "prev":
          actions.prev();
          break;
        case "close":
          actions.skip();
          break;
        case "download-selected":
          handleDownloadSelected();
          actions.complete();
          break;
        case "security-next":
          if (!runtimeState.selectedRole) return;
          if (runtimeState.selectedRole !== "admin") {
            actions.updateRuntimeState({ tourType: "whatsnew" });
            setIsTourOpen(true);
          }
          actions.complete();
          break;
        case "launch-admin":
          actions.updateRuntimeState({ tourType: "admin" });
          setIsTourOpen(true);
          break;
        case "launch-tools":
          actions.updateRuntimeState({ tourType: "whatsnew" });
          setIsTourOpen(true);
          break;
        case "launch-auto": {
          const tourType =
            serverExperience.effectiveIsAdmin ||
            runtimeState.selectedRole === "admin"
              ? "admin"
              : "whatsnew";
          actions.updateRuntimeState({ tourType });
          setIsTourOpen(true);
          break;
        }
        case "open-processor":
          actions.complete();
          navigate(PORTAL_BASENAME);
          break;
        case "skip-to-license":
          actions.complete();
          break;
        case "skip-tour":
          actions.complete();
          break;
        case "see-plans":
          actions.complete();
          navigate("/settings/billing");
          break;
      }
    },
    [
      actions,
      handleDownloadSelected,
      navigate,
      runtimeState.selectedRole,
      serverExperience.effectiveIsAdmin,
    ],
  );

  const isRTL =
    typeof document !== "undefined"
      ? document.documentElement.dir === "rtl"
      : false;
  const [isTourOpen, setIsTourOpen] = useState(false);

  useEffect(() => dispatchTourState(isTourOpen), [isTourOpen]);

  const tourOrch = useTourOrchestration();
  const adminTourOrch = useAdminTourOrchestration();

  useEffect(() => {
    if (externalTourRequested) {
      actions.updateRuntimeState({ tourType: requestedTourType });
      setIsTourOpen(true);
      clearTourRequest();
    }
  }, [externalTourRequested, requestedTourType, actions, clearTourRequest]);

  const finishTour = useCallback(() => {
    setIsTourOpen(false);
    if (runtimeState.tourType === "admin") {
      adminTourOrch.restoreAdminState();
    } else {
      tourOrch.restoreWorkbenchState();
    }
    // Advance to next onboarding step after tour completes
    actions.complete();
  }, [actions, adminTourOrch, runtimeState.tourType, tourOrch]);

  const handleAdvanceTour = useCallback(
    (args: AdvanceArgs) => {
      const {
        setCurrentStep,
        currentStep: tourCurrentStep,
        steps,
        setIsOpen,
      } = args;
      if (steps && tourCurrentStep === steps.length - 1) {
        setIsOpen(false);
        finishTour();
      } else if (steps) {
        setCurrentStep((s) => (s === steps.length - 1 ? 0 : s + 1));
      }
    },
    [finishTour],
  );

  const handleCloseTour = useCallback(
    (args: CloseArgs) => {
      args.setIsOpen(false);
      finishTour();
    },
    [finishTour],
  );

  const modalSlideCount = useMemo(() => {
    return activeFlow.filter((step) => step.type === "modal-slide").length;
  }, [activeFlow]);

  const currentModalSlideIndex = useMemo(() => {
    if (!currentStep || currentStep.type !== "modal-slide") return 0;
    const modalSlides = activeFlow.filter(
      (step) => step.type === "modal-slide",
    );
    return modalSlides.findIndex((step) => step.id === currentStep.id);
  }, [activeFlow, currentStep]);

  const onboardingLicenseRequested =
    isActive && currentStep?.id === "server-license";
  const handledLicenseRequest = useRef(false);
  useEffect(() => {
    const requested = showLicenseSlide || onboardingLicenseRequested;
    if (!requested) {
      handledLicenseRequest.current = false;
      return;
    }
    if (bypassOnboarding || onAuthRoute || handledLicenseRequest.current)
      return;
    handledLicenseRequest.current = true;
    if (showLicenseSlide) closeLicenseSlide();
    else actions.complete();
    if (
      serverExperience.effectiveIsAdmin &&
      !serverExperience.hasPaidLicense &&
      serverExperience.overFreeTierLimit === true
    ) {
      navigate(TEAM_CHECKOUT_PATH);
    }
  }, [
    showLicenseSlide,
    onboardingLicenseRequested,
    bypassOnboarding,
    onAuthRoute,
    closeLicenseSlide,
    actions,
    navigate,
    serverExperience.effectiveIsAdmin,
    serverExperience.hasPaidLicense,
    serverExperience.overFreeTierLimit,
  ]);

  if (bypassOnboarding) {
    return null;
  }

  if (onAuthRoute) {
    return null;
  }

  if (showLicenseSlide || onboardingLicenseRequested) return null;

  const tourComponent = isTourOpen ? (
    <Suspense fallback={null}>
      <OnboardingTourHost
        tourType={runtimeState.tourType}
        isRTL={isRTL}
        onAdvance={handleAdvanceTour}
        onClose={handleCloseTour}
      />
    </Suspense>
  ) : null;

  // If no active onboarding, just show the tour (which may or may not be open)
  if (isLoading || !isActive || !currentStep) {
    return tourComponent;
  }

  // If tour is open, hide the onboarding modal and just show the tour
  if (isTourOpen) {
    return tourComponent;
  }

  // Render the current onboarding step
  switch (currentStep.type) {
    case "tool-prompt":
      return (
        <Suspense fallback={null}>
          <ToolPanelModePrompt forceOpen={true} onComplete={actions.complete} />
        </Suspense>
      );

    case "modal-slide": {
      if (!currentStep.slideId) return null;
      return (
        <Suspense fallback={null}>
          <OnboardingActiveSlide
            slideId={currentStep.slideId}
            runtimeState={runtimeState}
            osInfo={osInfo}
            osOptions={osOptions}
            setSelectedDownloadUrl={setSelectedDownloadUrl}
            loginEnabled={serverExperience.loginEnabled}
            onRoleSelect={handleRoleSelect}
            modalSlideCount={modalSlideCount}
            currentModalSlideIndex={currentModalSlideIndex}
            onSkip={actions.skip}
            onAction={handleButtonAction}
            allowDismiss={currentStep.allowDismiss}
          />
        </Suspense>
      );
    }

    default:
      return null;
  }
}
