import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import OnboardingTour, {
  type AdvanceArgs,
  type CloseArgs,
} from "@editor/components/onboarding/OnboardingTour";
import { getTourSteps } from "@editor/components/onboarding/tourRegistry";
import { useTourOrchestration } from "@editor/contexts/TourOrchestrationContext";
import { useAdminTourOrchestration } from "@editor/contexts/AdminTourOrchestrationContext";
import { useFilesModalContext } from "@editor/contexts/FilesModalContext";
import "@editor/components/onboarding/OnboardingTour.css";

interface OnboardingTourHostProps {
  tourType: string;
  isRTL: boolean;
  onAdvance: (args: AdvanceArgs) => void;
  onClose: (args: CloseArgs) => void;
}

/** Loads reactour and the tour step builders only when a tour is actually opened. */
export default function OnboardingTourHost({
  tourType,
  isRTL,
  onAdvance,
  onClose,
}: OnboardingTourHostProps) {
  const { t } = useTranslation();
  const { openFilesModal, closeFilesModal } = useFilesModalContext();
  const tourOrch = useTourOrchestration();
  const adminTourOrch = useAdminTourOrchestration();

  const tourSteps = useMemo(
    () =>
      getTourSteps(tourType, {
        t,
        workbench: tourOrch,
        admin: adminTourOrch,
        openFilesModal,
        closeFilesModal,
      }),
    [tourType, t, tourOrch, adminTourOrch, openFilesModal, closeFilesModal],
  );

  return (
    <OnboardingTour
      isOpen={true}
      tourSteps={tourSteps}
      tourType={tourType}
      isRTL={isRTL}
      t={t}
      onAdvance={onAdvance}
      onClose={onClose}
    />
  );
}
