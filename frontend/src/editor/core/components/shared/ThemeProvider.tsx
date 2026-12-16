import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  ReactNode,
} from "react";
import { MantineProvider } from "@mantine/core";
import { useIsomorphicEffect } from "@mantine/hooks";
import { usePreferences } from "@editor/contexts/PreferencesContext";
import { useRememberThemeMode } from "@editor/hooks/useRememberThemeMode";
import {
  mantineTheme,
  appCssVariablesResolver,
} from "@editor/theme/mantineTheme";
import { ToastProvider } from "@editor/components/toast";
import ToastRenderer from "@editor/components/toast/ToastRenderer";
import { ToastPortalBinder } from "@editor/components/toast";
import {
  type ColorScheme,
  type ThemeMode,
  getSystemTheme,
  resolveColorScheme,
} from "@editor/constants/theme";
// SUI shared design-system tokens (used by @editor/ui); key on `data-theme`.
import "@editor/tokens/tokens.css";
import "@editor/theme/index.css";

interface ThemeContextType {
  themeMode: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  forcedTheme?: ColorScheme;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}

interface ThemeProviderProps {
  children: ReactNode;
  /**
   * Pins the scheme without reading or saving the preference, for hosts that
   * own the theme such as Storybook's toolbar. setTheme is a no-op while set,
   * and a ThemeProvider nested inside inherits the pin.
   */
  forcedTheme?: ColorScheme;
}

export function ThemeProvider({
  children,
  forcedTheme: ownForcedTheme,
}: ThemeProviderProps) {
  // A nested provider (the editor's own, inside a story) keeps the outer pin, or it
  // would rewrite <html> from the preference and undo the host's theme.
  const outer = useContext(ThemeContext);
  const forcedTheme = ownForcedTheme ?? outer?.forcedTheme;
  // preferences.theme is the single source of truth.
  const { preferences, updatePreference } = usePreferences();
  useRememberThemeMode(preferences.theme);
  const themeMode = forcedTheme ?? preferences.theme;
  const setTheme = useCallback(
    (mode: ThemeMode) => {
      if (!forcedTheme) updatePreference("theme", mode);
    },
    [forcedTheme, updatePreference],
  );

  // Track the OS scheme so "system" updates live; only subscribe while on system.
  // If matchMedia is unavailable we bail out and keep the seeded value, which
  // getSystemTheme already defaults to light — so it never crashes.
  const [systemScheme, setSystemScheme] = useState(getSystemTheme);
  useIsomorphicEffect(() => {
    if (themeMode !== "system") return;
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemScheme(media.matches ? "dark" : "light");
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [themeMode]);

  const colorScheme = resolveColorScheme(themeMode, systemScheme);

  // Mirror the scheme to <html>. The accent is fixed to the default (neutral
  // surfaces + blue buttons): data-accent="default" and no --user-* overrides,
  // so colors.css resolves --c-primary to its static blue fallback.
  useIsomorphicEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", colorScheme);
    root.setAttribute("data-app-theme", "custom");
    root.setAttribute("data-accent", "default");
  }, [colorScheme]);

  const value = useMemo<ThemeContextType>(
    () => ({ themeMode, setTheme, forcedTheme }),
    [themeMode, setTheme, forcedTheme],
  );

  return (
    <ThemeContext.Provider value={value}>
      <MantineProvider
        theme={mantineTheme}
        cssVariablesResolver={appCssVariablesResolver}
        defaultColorScheme={colorScheme}
        forceColorScheme={colorScheme}
      >
        <ToastProvider>
          <ToastPortalBinder />
          {children}
          <ToastRenderer />
        </ToastProvider>
      </MantineProvider>
    </ThemeContext.Provider>
  );
}
