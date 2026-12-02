import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { type ThemeMode } from "@editor/constants/theme";

export function useRememberThemeMode(mode: ThemeMode): void {
  useEffect(() => {
    // A failed write only costs the next launch its matching loading colour.
    void invoke("remember_theme_mode", { mode }).catch(() => {});
  }, [mode]);
}
