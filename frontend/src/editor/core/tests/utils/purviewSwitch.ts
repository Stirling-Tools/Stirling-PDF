// Loaded with the test file: inside a hook, a cold first import can outlast its timeout.
import "@editor/services/purviewModule";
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
