import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { ReportControl } from "@editor/hooks/tools/checkAccessibility/reportFocus";
import type { AccessibilityCategoryId } from "@editor/utils/accessibilityAssessment";
import type { AccessibilityFixTarget } from "@editor/utils/accessibilityFixes";
import { showControl } from "@editor/utils/showControl";

/**
 * A requested control the report is showing, for one commit: a new value for
 * each request, so the sections holding it open in the commit that brings it,
 * and the control is shown by then.
 */
export interface ReportReveal {
  control: ReportControl;
  area: AccessibilityCategoryId;
  /** Set when the control is an issue's fix button, whose issue opens too. */
  issueFix: AccessibilityFixTarget | null;
}

export const ReportRevealContext = createContext<ReportReveal | null>(null);

/**
 * A section's open state, opened while rendering the reveal it `holds`, not in
 * an effect after: the control inside is then out of the closed section's inert
 * subtree when its own effect focuses it.
 */
export function useRevealableOpen(
  holds: (reveal: ReportReveal) => boolean,
): [boolean, Dispatch<SetStateAction<boolean>>] {
  const reveal = useContext(ReportRevealContext);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<ReportReveal | null>(null);
  if (reveal !== seen) {
    setSeen(reveal);
    if (reveal && holds(reveal)) setOpen(true);
  }
  return [open, setOpen];
}

/** A ref for the element that shows `control`; focused, scrolled to and flashed when revealed. */
export function useRevealedControl<T extends HTMLElement>(
  control: ReportControl | null,
): RefObject<T | null> {
  const reveal = useContext(ReportRevealContext);
  const ref = useRef<T>(null);
  useEffect(() => {
    if (control && reveal?.control === control && ref.current)
      showControl(ref.current);
  }, [reveal, control]);
  return ref;
}
