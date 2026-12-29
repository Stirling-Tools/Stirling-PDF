import React, {
  createContext,
  useContext,
  useState,
  ReactNode,
  useCallback,
  useRef,
} from "react";
import { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";
import { SignatureFieldPickerProvider } from "@editor/contexts/SignatureFieldPickerContext";
import type {
  SignatureAPI,
  HistoryAPI,
  AnnotationAPI,
} from "@editor/components/viewer/viewerTypes";

export interface PlacedSignature {
  id: string;
  pageIndex: number;
  imageSrc?: string;
}

// Signature state interface
interface SignatureState {
  // Current signature configuration from the tool
  signatureConfig: SignParameters | null;
  // Whether we're in signature placement mode
  isPlacementMode: boolean;
  // Whether that mode is stamp placement, which the viewer re-arms when it remounts
  isStampPlacementRequested: boolean;
  // Whether signatures have been applied (allows export)
  signaturesApplied: boolean;
  // Size (in PDF units) we want newly placed signatures to use
  placementSize: { width: number; height: number } | null;
  // Size (in screen units) used by the general annotation stamp flow
  placementPreviewSize: { width: number; height: number } | null;
  placedSignatures: PlacedSignature[];
  // Whether the viewer's signature API is mounted on a loaded document
  isSignatureApiReady: boolean;
  isApplyingSignatures: boolean;
}

// Signature actions interface
interface SignatureActions {
  setSignatureConfig: (config: SignParameters | null) => void;
  setPlacementMode: (enabled: boolean) => void;
  activateDrawMode: () => void;
  deactivateDrawMode: () => void;
  activateSignaturePlacementMode: () => void;
  activateDeleteMode: () => void;
  updateDrawSettings: (color: string, size: number) => void;
  undo: () => void;
  redo: () => void;
  storeImageData: (id: string, data: string) => void;
  getImageData: (id: string) => string | undefined;
  setSignaturesApplied: (applied: boolean) => void;
  setPlacementSize: (size: { width: number; height: number } | null) => void;
  setPlacementPreviewSize: (
    size: { width: number; height: number } | null,
  ) => void;
  setPlacedSignatures: (placed: PlacedSignature[]) => void;
  setSignatureApiReady: (ready: boolean) => void;
  setApplyingSignatures: (applying: boolean) => void;
}

// Combined context interface
interface SignatureContextValue extends SignatureState, SignatureActions {
  /** The mounted Sign tool's Apply action; rejects when navigation must wait. */
  applySignaturesRef: React.RefObject<(() => Promise<void>) | null>;
  signatureApiRef: React.RefObject<SignatureAPI | null>;
  /**
   * Set while a tool that redraws the text it placed is open, one symbol per
   * opening, so text placed by another tool or an earlier opening is left alone.
   */
  placedTextSessionRef: React.RefObject<symbol | null>;
  annotationApiRef: React.RefObject<AnnotationAPI | null>;
  historyApiRef: React.RefObject<HistoryAPI | null>;
}

// Create context
const SignatureContext = createContext<SignatureContextValue | undefined>(
  undefined,
);

// Initial state
const initialState: SignatureState = {
  signatureConfig: null,
  isPlacementMode: false,
  isStampPlacementRequested: false,
  signaturesApplied: true, // Start as true (no signatures placed yet)
  placementSize: null,
  placementPreviewSize: null,
  placedSignatures: [],
  isSignatureApiReady: false,
  isApplyingSignatures: false,
};

export const hasSameSignatureAppearance = (
  previous: SignParameters | null,
  next: SignParameters | null,
): boolean =>
  previous?.signatureType === next?.signatureType &&
  previous?.signatureData === next?.signatureData &&
  previous?.signerName === next?.signerName &&
  previous?.fontFamily === next?.fontFamily &&
  previous?.fontSize === next?.fontSize &&
  previous?.textColor === next?.textColor &&
  previous?.textAlign === next?.textAlign;

// Provider component
export const SignatureProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [state, setState] = useState<SignatureState>(initialState);
  const applySignaturesRef = useRef<(() => Promise<void>) | null>(null);
  const signatureApiRef = useRef<SignatureAPI>(null);
  const placedTextSessionRef = useRef<symbol | null>(null);
  const annotationApiRef = useRef<AnnotationAPI>(null);
  const historyApiRef = useRef<HistoryAPI>(null);
  const imageDataStore = useRef<Map<string, string>>(new Map());

  // Actions
  const setSignatureConfig = useCallback((config: SignParameters | null) => {
    setState((prev) => ({
      ...prev,
      signatureConfig: config,
      placementSize: hasSameSignatureAppearance(prev.signatureConfig, config)
        ? prev.placementSize
        : null,
    }));
  }, []);

  const setPlacementMode = useCallback((enabled: boolean) => {
    setState((prev) => ({
      ...prev,
      isPlacementMode: enabled,
    }));
  }, []);

  const setActiveMode = useCallback((enabled: boolean, stamp: boolean) => {
    setState((prev) => ({
      ...prev,
      isPlacementMode: enabled,
      isStampPlacementRequested: stamp,
    }));
  }, []);

  const activateDrawMode = useCallback(() => {
    if (signatureApiRef.current) {
      signatureApiRef.current.activateDrawMode();
      setActiveMode(true, false);
    }
  }, [setActiveMode]);

  const deactivateDrawMode = useCallback(() => {
    if (signatureApiRef.current) {
      signatureApiRef.current.deactivateTools();
    }
    setActiveMode(false, false);
  }, [setActiveMode]);

  const activateSignaturePlacementMode = useCallback(() => {
    if (signatureApiRef.current) {
      signatureApiRef.current.activateSignaturePlacementMode();
      setActiveMode(true, true);
    }
  }, [setActiveMode]);

  const activateDeleteMode = useCallback(() => {
    if (signatureApiRef.current) {
      signatureApiRef.current.activateDeleteMode();
      setActiveMode(true, false);
    }
  }, [setActiveMode]);

  const updateDrawSettings = useCallback((color: string, size: number) => {
    if (signatureApiRef.current) {
      signatureApiRef.current.updateDrawSettings(color, size);
    }
  }, []);

  const undo = useCallback(() => {
    if (historyApiRef.current) {
      historyApiRef.current.undo();
    }
  }, []);

  const redo = useCallback(() => {
    if (historyApiRef.current) {
      historyApiRef.current.redo();
    }
  }, []);

  const storeImageData = useCallback((id: string, data: string) => {
    imageDataStore.current.set(id, data);
  }, []);

  const getImageData = useCallback((id: string) => {
    return imageDataStore.current.get(id);
  }, []);

  const setSignaturesApplied = useCallback((applied: boolean) => {
    setState((prev) => ({
      ...prev,
      signaturesApplied: applied,
    }));
  }, []);

  const setPlacementSize = useCallback(
    (size: { width: number; height: number } | null) => {
      setState((prev) => {
        const prevSize = prev.placementSize;
        const same =
          (prevSize === null && size === null) ||
          (prevSize !== null &&
            size !== null &&
            Math.abs(prevSize.width - size.width) < 0.5 &&
            Math.abs(prevSize.height - size.height) < 0.5);

        if (same) {
          return prev;
        }

        return {
          ...prev,
          placementSize: size,
        };
      });
    },
    [],
  );

  const setPlacementPreviewSize = useCallback(
    (size: { width: number; height: number } | null) => {
      setState((prev) => ({ ...prev, placementPreviewSize: size }));
    },
    [],
  );

  const setPlacedSignatures = useCallback((placed: PlacedSignature[]) => {
    setState((prev) => ({ ...prev, placedSignatures: placed }));
  }, []);

  const setSignatureApiReady = useCallback((ready: boolean) => {
    setState((prev) =>
      prev.isSignatureApiReady === ready
        ? prev
        : { ...prev, isSignatureApiReady: ready },
    );
  }, []);

  const setApplyingSignatures = useCallback((applying: boolean) => {
    setState((prev) => ({ ...prev, isApplyingSignatures: applying }));
  }, []);

  // No auto-activation - all modes use manual buttons

  const contextValue: SignatureContextValue = {
    ...state,
    applySignaturesRef,
    signatureApiRef,
    placedTextSessionRef,
    annotationApiRef,
    historyApiRef,
    setSignatureConfig,
    setPlacementMode,
    activateDrawMode,
    deactivateDrawMode,
    activateSignaturePlacementMode,
    activateDeleteMode,
    updateDrawSettings,
    undo,
    redo,
    storeImageData,
    getImageData,
    setSignaturesApplied,
    setPlacementSize,
    setPlacementPreviewSize,
    setPlacedSignatures,
    setSignatureApiReady,
    setApplyingSignatures,
  };

  return (
    <SignatureContext.Provider value={contextValue}>
      <SignatureFieldPickerProvider>{children}</SignatureFieldPickerProvider>
    </SignatureContext.Provider>
  );
};

// Hook to use signature context
export const useSignature = (): SignatureContextValue => {
  const context = useContext(SignatureContext);
  if (context === undefined) {
    throw new Error("useSignature must be used within a SignatureProvider");
  }
  return context;
};
