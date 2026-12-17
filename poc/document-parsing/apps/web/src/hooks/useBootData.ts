import { useEffect, useState } from "react";
import { fetchCapabilities, fetchSamples } from "../api/client";
import type { Capabilities, Sample } from "../types";

const CAPS_POLL_MS = 15_000;

export interface BootData {
  samples: Sample[] | null;
  samplesError: string | null;
  caps: Capabilities | null;
  capsError: string | null;
}

// Capabilities are polled so modes light up when the engine finishes starting.
export function useBootData(): BootData {
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [samplesError, setSamplesError] = useState<string | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [capsError, setCapsError] = useState<string | null>(null);

  useEffect(() => {
    fetchSamples()
      .then(setSamples)
      .catch((e: Error) => setSamplesError(e.message));
  }, []);

  useEffect(() => {
    const load = () =>
      fetchCapabilities()
        .then((c) => (setCaps(c), setCapsError(null)))
        .catch((e: Error) => setCapsError(e.message));
    void load();
    const t = setInterval(load, CAPS_POLL_MS);
    return () => clearInterval(t);
  }, []);

  return { samples, samplesError, caps, capsError };
}
