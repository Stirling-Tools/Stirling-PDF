import { useSeatManagement as useCloudSeatManagement } from "@processor-cloud/seatManagement";
import { useSeatManagement as useServerSeatManagement } from "@editor-proprietary/portal/seatManagement";
import { editionHook } from "@processor/edition";

export const useSeatManagement = editionHook(
  useCloudSeatManagement,
  useServerSeatManagement,
);
