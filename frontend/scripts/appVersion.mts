import { readFileSync } from "node:fs";

const tauriConfig: { version: string } = JSON.parse(
  readFileSync(
    new URL("../src-tauri/tauri.conf.json", import.meta.url),
    "utf8",
  ),
);

/**
 * Vite `define` entry for `__APP_VERSION__`. The app build, Storybook and the
 * tests each have their own config and all need it, or the name is undefined at
 * runtime. Gradle's `syncAppVersion` keeps the source file on the project version.
 */
export const appVersionDefine = {
  __APP_VERSION__: JSON.stringify(tauriConfig.version),
};
