import { useCallback, useEffect, useRef, useState } from "react";
import { useSignature } from "@editor/contexts/SignatureContext";
import type { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";
import type { WalletEntry } from "@editor/components/tools/sign/wallet/walletEntry";

const OVERLAY_SELECTOR = '[role="dialog"], [role="menu"]';

function isOverlayOpen() {
  return Array.from(document.querySelectorAll(OVERLAY_SELECTOR)).some(
    (overlay) => overlay.getClientRects().length > 0,
  );
}

function useEscapeKey(enabled: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isOverlayOpen()) return;
      event.preventDefault();
      onEscape();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [enabled, onEscape]);
}

// The viewer can mount after a signature is armed (slow loads), so activate once it is ready.
function useActivateWhenViewerReady(armed: boolean, onActivate: () => void) {
  const { isSignatureApiReady, isPlacementMode } = useSignature();
  const pending = useRef(false);
  pending.current = armed && !isPlacementMode;
  const activateRef = useRef(onActivate);
  activateRef.current = onActivate;

  useEffect(() => {
    if (isSignatureApiReady && pending.current) activateRef.current();
  }, [isSignatureApiReady]);
}

interface SignaturePlacementOptions {
  onParameterChange: <K extends keyof SignParameters>(
    key: K,
    value: SignParameters[K],
  ) => void;
  onActivate: () => void;
  onDeactivate: () => void;
}

export function useSignaturePlacement({
  onParameterChange,
  onActivate,
  onDeactivate,
}: SignaturePlacementOptions) {
  const { isPlacementMode, isApplyingSignatures } = useSignature();
  const [armedKey, setArmedKey] = useState<string | null>(null);

  const arm = useCallback(
    (entry: WalletEntry) => {
      onParameterChange(
        "signatureType",
        entry.type === "canvas" ? "canvas" : "image",
      );
      onParameterChange("signatureData", entry.dataUrl);
      setArmedKey(entry.key);
      onActivate();
    },
    [onActivate, onParameterChange],
  );

  const stop = useCallback(() => {
    setArmedKey(null);
    onDeactivate();
    onParameterChange("signatureData", undefined);
  }, [onDeactivate, onParameterChange]);

  useEffect(() => {
    if (isApplyingSignatures && armedKey !== null) stop();
  }, [isApplyingSignatures, armedKey, stop]);

  useEscapeKey(armedKey !== null, stop);
  useActivateWhenViewerReady(armedKey !== null, onActivate);

  const placingKey = isPlacementMode ? armedKey : null;

  const toggle = useCallback(
    (entry: WalletEntry) => (placingKey === entry.key ? stop() : arm(entry)),
    [arm, placingKey, stop],
  );

  return { placingKey, arm, stop, toggle, rekey: setArmedKey };
}

export type SignaturePlacement = ReturnType<typeof useSignaturePlacement>;

/** Arms the signature the user starts with (default, else last used) once the library loads. */
export function useArmStartSignature(
  ready: boolean,
  startEntry: WalletEntry | null,
  arm: (entry: WalletEntry) => void,
) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !ready) return;
    done.current = true;
    if (startEntry) arm(startEntry);
  }, [arm, startEntry, ready]);
}
