import { useMemo } from "react";
import OnboardingModalSlide from "@editor/components/onboarding/OnboardingModalSlide";
import {
  SLIDE_DEFINITIONS,
  type ButtonAction,
  type SlideId,
} from "@editor/components/onboarding/onboardingFlowConfig";
import type { OnboardingRuntimeState } from "@editor/components/onboarding/orchestrator/onboardingConfig";
import type { OSOption } from "@editor/components/onboarding/slides/DesktopInstallTitle";

interface OnboardingActiveSlideProps {
  slideId: SlideId;
  runtimeState: OnboardingRuntimeState;
  osInfo: { label: string; url: string };
  osOptions: OSOption[];
  setSelectedDownloadUrl: (url: string) => void;
  loginEnabled: boolean;
  onRoleSelect: (role: "admin" | "user" | null) => void;
  modalSlideCount: number;
  currentModalSlideIndex: number;
  onSkip: () => void;
  onAction: (action: ButtonAction) => void;
  allowDismiss?: boolean;
}

/**
 * Keeps the slide definitions (and their lazy-loaded MFA QR code) out of the
 * Onboarding shell, which mounts on every page load just to listen for tours.
 */
export default function OnboardingActiveSlide({
  slideId,
  runtimeState,
  osInfo,
  osOptions,
  setSelectedDownloadUrl,
  loginEnabled,
  onRoleSelect,
  modalSlideCount,
  currentModalSlideIndex,
  onSkip,
  onAction,
  allowDismiss,
}: OnboardingActiveSlideProps) {
  const slideDefinition = SLIDE_DEFINITIONS[slideId];
  const slideContent = useMemo(
    () =>
      slideDefinition.createSlide({
        osLabel: osInfo.label,
        osUrl: osInfo.url,
        osOptions,
        onDownloadUrlChange: setSelectedDownloadUrl,
        selectedRole: runtimeState.selectedRole,
        onRoleSelect,
        licenseNotice: runtimeState.licenseNotice,
        loginEnabled,
        firstLoginUsername: runtimeState.firstLoginUsername,
        usingDefaultCredentials: runtimeState.usingDefaultCredentials,
      }),
    [
      slideDefinition,
      osInfo,
      osOptions,
      setSelectedDownloadUrl,
      runtimeState.selectedRole,
      runtimeState.licenseNotice,
      runtimeState.firstLoginUsername,
      runtimeState.usingDefaultCredentials,
      onRoleSelect,
      loginEnabled,
    ],
  );

  if (!slideDefinition || !slideContent) return null;

  return (
    <OnboardingModalSlide
      slideDefinition={slideDefinition}
      slideContent={slideContent}
      runtimeState={runtimeState}
      modalSlideCount={modalSlideCount}
      currentModalSlideIndex={currentModalSlideIndex}
      onSkip={onSkip}
      onAction={onAction}
      allowDismiss={allowDismiss}
    />
  );
}
