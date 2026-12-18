import { useCallback } from "react";
import { useUI } from "@processor/contexts/UIContext";

/**
 * SaaS processor: the settings page it hosts carries the same Usage & Billing
 * section the editor opens, so the footer's credits row lands both apps in one
 * place.
 */
export function useOpenPlan(): (() => void) | null {
  const { openSettings } = useUI();
  return useCallback(() => openSettings("billing"), [openSettings]);
}
