import type { SeatManagement } from "@processor/api/seatManagement";
import { useSeatManagement as useServerSeatManagement } from "@editor-proprietary/portal/seatManagement";
import { editionHook } from "@processor/edition";

/** Stripe's checkout cannot open inside the desktop app, so Stirling Cloud seats change in billing on the web. */
function useCloudSeatManagement(): SeatManagement {
  return { available: false, busy: false, open: () => {} };
}

export const useSeatManagement = editionHook(
  useCloudSeatManagement,
  useServerSeatManagement,
);
