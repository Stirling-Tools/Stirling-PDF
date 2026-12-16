import { useSyncExternalStore } from "react";
import type { FileId } from "@editor/types/file";
import type { SignRequestDetail } from "@editor/types/signingSession";

/** A request being signed in the Sign tool, tied to the workspace copy of its document. */
export interface ActiveSignRequest {
  request: SignRequestDetail;
  fileId: FileId;
}

let active: ActiveSignRequest | null = null;
const listeners = new Set<() => void>();

export function setActiveSignRequest(next: ActiveSignRequest | null) {
  active = next;
  listeners.forEach((listener) => listener());
}

export function getActiveSignRequest() {
  return active;
}

export function useActiveSignRequest(): ActiveSignRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => active,
  );
}
