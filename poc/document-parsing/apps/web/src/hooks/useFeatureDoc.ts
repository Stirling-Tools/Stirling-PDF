import { useEffect, useState } from "react";
import { fetchSamplePdf } from "../api/client";
import type { StirlingDocument } from "../types";
import { parseInBrowser } from "./browserParse";
import { usePdf, type LoadedPdf } from "./usePdf";

export interface FeatureDoc {
  bytes: Uint8Array | null;
  loaded: LoadedPdf | null;
  doc: StirlingDocument | null;
  error: string | null;
}

// Fast mode in a browser worker: the spec every feature demo runs on.
export function useParsedBytes(bytes: Uint8Array | null): Omit<FeatureDoc, "bytes"> {
  const { loaded, error: pdfError } = usePdf(bytes);
  const [doc, setDoc] = useState<StirlingDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDoc(null);
    setError(null);
    if (!bytes) return;
    const run = parseInBrowser(bytes, () => {});
    run.promise.then(setDoc, (e: Error) => setError(e.message));
    return run.cancel;
  }, [bytes]);
  return { loaded, doc, error: error ?? pdfError };
}

export function useSampleBytes(sampleId: string | null): { bytes: Uint8Array | null; error: string | null } {
  const [state, setState] = useState<{ bytes: Uint8Array | null; error: string | null }>({ bytes: null, error: null });
  useEffect(() => {
    setState({ bytes: null, error: null });
    if (!sampleId) return;
    let alive = true;
    fetchSamplePdf(sampleId).then(
      (bytes) => alive && setState({ bytes, error: null }),
      (e: Error) => alive && setState({ bytes: null, error: e.message }),
    );
    return () => {
      alive = false;
    };
  }, [sampleId]);
  return state;
}

export function useSampleDoc(sampleId: string | null): FeatureDoc {
  const { bytes, error } = useSampleBytes(sampleId);
  const parsed = useParsedBytes(bytes);
  return { bytes, ...parsed, error: error ?? parsed.error };
}
