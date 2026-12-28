import { useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  useWorkbenchBarButtons,
  type WorkbenchBarButtonWithAction,
} from "@editor/hooks/useWorkbenchBarButtons";
import type { WorkbenchBarSection } from "@editor/types/workbenchBar";

interface WorkbenchBarSlotProps {
  /** Unique across everything registered in the bar at the time. */
  id: string;
  section: WorkbenchBarSection;
  order: number;
  children: ReactNode;
}

/**
 * Draws its children in the workbench bar while mounted. Portalled into one
 * registered item, so controls that change on every keystroke, such as a find
 * box, neither re-register nor lose focus.
 */
export function WorkbenchBarSlot({
  id,
  section,
  order,
  children,
}: WorkbenchBarSlotProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const buttons = useMemo<WorkbenchBarButtonWithAction[]>(
    () => [
      {
        id,
        section,
        order,
        render: ({ disabled }) => (
          <div ref={setHost} className="nonpdf-bar-slot" inert={disabled} />
        ),
      },
    ],
    [id, section, order],
  );
  useWorkbenchBarButtons(buttons);
  return host && createPortal(children, host);
}
