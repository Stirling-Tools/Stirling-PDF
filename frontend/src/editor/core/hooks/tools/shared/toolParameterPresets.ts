type ToolSettings = Record<string, unknown>;

const pending = new Map<string, ToolSettings>();
const listeners = new Set<() => void>();

/**
 * Hands settings to the tool whose parameters are keyed by `endpointName`, for something
 * outside the tool (the AI assistant) to fill it in. The tool merges them over its current
 * settings once: straight away if it is open, otherwise when it next opens. A newer offer for
 * the same tool replaces an unclaimed one.
 */
export function offerToolSettings(
  endpointName: string,
  settings: ToolSettings,
): void {
  pending.set(endpointName, settings);
  listeners.forEach((listener) => listener());
}

export function claimToolSettings(
  endpointName: string,
): ToolSettings | undefined {
  const settings = pending.get(endpointName);
  pending.delete(endpointName);
  return settings;
}

export function subscribeToToolSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
