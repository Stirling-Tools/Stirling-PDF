import type { WorkbenchType } from "@editor/types/workbench";

/** Where the user was before opening signing, so closing it returns there. */
export interface SigningOrigin {
  path: string;
  workbench?: WorkbenchType;
}

let origin: SigningOrigin | null = null;

/** Called on the way in, before the route changes. */
export function rememberSigningOrigin(path: string): void {
  origin = { path };
}

/** The view is only known to the editor, which may mount after the route changes. */
export function rememberSigningOriginView(workbench: WorkbenchType): void {
  if (origin && !origin.workbench) origin.workbench = workbench;
}

export function getSigningOrigin(): SigningOrigin | null {
  return origin;
}

/** Read once on the way out, so a later visit records its own origin. */
export function takeSigningOrigin(): SigningOrigin | null {
  const taken = origin;
  origin = null;
  return taken;
}
