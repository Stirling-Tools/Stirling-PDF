import { version } from "../../../../src-tauri/tauri.conf.json"; // oxlint-disable-line no-restricted-imports -- Outside app paths

/**
 * The release this frontend was built from. The server reports its own version
 * separately, and the two differ when they are deployed apart. Gradle's
 * `syncAppVersion` keeps the source file on the project version.
 */
export const APP_VERSION: string = version;
