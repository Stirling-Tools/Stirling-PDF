import { type ThemeMode } from "@editor/constants/theme";

/**
 * Hands the theme preference to a host that draws a window before the app has
 * loaded, so that window can match it. Called on every change; a no-op where
 * nothing is drawn before the app.
 */
export function useRememberThemeMode(_mode: ThemeMode): void {}
