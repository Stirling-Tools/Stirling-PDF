import { useEffect, useState } from "react";
import {
  connectionModeService,
  isOfflineLicensed,
} from "@editor/services/connectionModeService";

/** Whether this install runs offline on a licence key; see {@link isOfflineLicensed}. */
export function useOfflineLicensed(): boolean {
  const [licensed, setLicensed] = useState(() =>
    connectionModeService.getCachedOfflineLicensed(),
  );
  useEffect(() => {
    let current = true;
    void connectionModeService.getCurrentConfig().then(
      (config) => {
        if (current) setLicensed(isOfflineLicensed(config));
      },
      () => undefined,
    );
    const unsubscribe = connectionModeService.subscribeToModeChanges(
      (config) => {
        // A change can land before the saved config resolves; that read is stale.
        current = false;
        setLicensed(isOfflineLicensed(config));
      },
    );
    return () => {
      current = false;
      unsubscribe();
    };
  }, []);
  return licensed;
}
