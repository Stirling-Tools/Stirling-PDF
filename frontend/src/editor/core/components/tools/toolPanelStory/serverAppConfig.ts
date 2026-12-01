/**
 * A started server's app-config: the AI engine on, and the backend's
 * dependencies ready, which the desktop build waits for before it runs a tool.
 */
export const SERVER_APP_CONFIG: Readonly<Record<string, unknown>> = {
  aiEngineEnabled: true,
  dependenciesReady: true,
};
