import { invoke } from "@tauri-apps/api/core";

export enum DesktopOs {
  Mac = "macos",
  Windows = "windows",
  Linux = "linux",
  Unknown = "unknown",
}

let desktopOsPromise: Promise<DesktopOs> | null = null;
let resolvedDesktopOs: DesktopOs | null = null;

export async function getDesktopOs() {
  if (!desktopOsPromise) {
    desktopOsPromise = invoke<DesktopOs>("get_desktop_os").then(
      (os) => {
        resolvedDesktopOs = os;
        return os;
      },
      (error: unknown) => {
        resolvedDesktopOs = DesktopOs.Unknown;
        throw error;
      },
    );
  }

  return desktopOsPromise;
}

/** The OS once {@link getDesktopOs} has settled (Unknown if it failed), else
 *  null. */
export function peekDesktopOs(): DesktopOs | null {
  return resolvedDesktopOs;
}
