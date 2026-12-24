import {
  enablePurview,
  loadPurview,
  resetPurview,
} from "@editor/services/purview";

/** The state of a server whose config says Purview protection is on, chunk loaded. */
export async function turnPurviewOn(): Promise<void> {
  enablePurview();
  await loadPurview();
}

export const turnPurviewOff = resetPurview;
