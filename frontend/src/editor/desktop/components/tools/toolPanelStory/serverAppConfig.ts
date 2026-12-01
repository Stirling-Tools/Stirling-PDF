import { SERVER_APP_CONFIG as SERVER_DEFAULTS } from "@editor-core/components/tools/toolPanelStory/serverAppConfig";

/**
 * In local mode the server is the bundled backend. It runs in Tauri mode, so it
 * always offers hardware signing, and the desktop shell takes that flag from it.
 */
export const SERVER_APP_CONFIG: Readonly<Record<string, unknown>> = {
  ...SERVER_DEFAULTS,
  hardwareSigningAvailable: true,
};
