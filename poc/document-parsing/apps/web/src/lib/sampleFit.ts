import type { ModeId, Sample } from "../types";

export function fitsMode(sample: Sample, mode: ModeId): boolean {
  return (sample.bestModes ?? []).includes(mode);
}

// Fitting samples first, manifest order kept inside each group.
export function splitByFit(samples: Sample[], mode: ModeId): { fit: Sample[]; rest: Sample[] } {
  return { fit: samples.filter((s) => fitsMode(s, mode)), rest: samples.filter((s) => !fitsMode(s, mode)) };
}

// The sample to switch to when the current one does not suit the new mode; null means stay.
export function sampleToSwitch(samples: Sample[] | null, currentId: string | null, mode: ModeId): Sample | null {
  if (!samples?.length || !currentId) return null;
  const current = samples.find((s) => s.id === currentId);
  if (current && fitsMode(current, mode)) return null;
  return samples.find((s) => fitsMode(s, mode)) ?? null;
}
