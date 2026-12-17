import { useCallback, useRef, useState } from "react";
import { fetchSamplePdf } from "../api/client";
import type { Sample } from "../types";

export interface Source {
  kind: "sample" | "upload";
  id: string | null;
  name: string;
}

export interface SourceState {
  source: Source | null;
  bytes: Uint8Array | null;
  error: string | null;
  loading: boolean;
  pickSample: (s: Sample) => Promise<void>;
  upload: (f: File) => Promise<void>;
}

export function useSource(): SourceState {
  const [source, setSource] = useState<Source | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const token = useRef(0);

  // Only the latest pick wins if the presenter clicks quickly.
  const load = useCallback(async (next: Source, read: () => Promise<Uint8Array>) => {
    const my = ++token.current;
    setLoading(true);
    setError(null);
    try {
      const data = await read();
      if (my !== token.current) return;
      setSource(next);
      setBytes(data);
    } catch (e) {
      if (my === token.current) setError(`Could not load ${next.name}: ${(e as Error).message}`);
    } finally {
      if (my === token.current) setLoading(false);
    }
  }, []);

  const pickSample = useCallback((s: Sample) => load({ kind: "sample", id: s.id, name: `${s.id}.pdf` }, () => fetchSamplePdf(s.id)), [load]);
  const upload = useCallback(
    (f: File) => load({ kind: "upload", id: null, name: f.name }, async () => new Uint8Array(await f.arrayBuffer())),
    [load],
  );

  return { source, bytes, error, loading, pickSample, upload };
}
