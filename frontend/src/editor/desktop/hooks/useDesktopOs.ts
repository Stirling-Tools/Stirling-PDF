import { useEffect, useState } from "react";
import {
  DesktopOs,
  getDesktopOs,
  peekDesktopOs,
} from "@editor/services/platformService";

/** The OS, or null until the first lookup in the app has answered. Later
 *  callers start with the answer, so a menu opened after startup never
 *  renders a placeholder. A failed lookup reads as Unknown. */
export function useDesktopOs(): DesktopOs | null {
  const [os, setOs] = useState(peekDesktopOs);

  useEffect(() => {
    if (os) return;
    let cancelled = false;
    getDesktopOs()
      .catch(() => DesktopOs.Unknown)
      .then((resolved) => {
        if (!cancelled) setOs(resolved);
      });
    return () => {
      cancelled = true;
    };
  }, [os]);

  return os;
}
