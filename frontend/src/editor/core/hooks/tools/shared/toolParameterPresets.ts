export type ToolSettings = Record<string, unknown>;

interface Offer {
  settings: ToolSettings;
  /** Called with the setting names the tool accepted. */
  settle: (applied: string[]) => void;
}

const pending = new Map<string, Offer>();
const listeners = new Set<() => void>();

/**
 * Hands settings to the tool whose parameters are keyed by `endpointName`, for something
 * outside the tool (the AI assistant) to fill it in. The tool merges them over its current
 * settings once: straight away if it is open, otherwise when it next opens. It keeps only names
 * it already has, with a value of the same type, so a caller can never add or retype a setting.
 *
 * Resolves with the names the tool accepted; with none if a newer offer for the same tool
 * replaces this one first. Never resolves if the tool does not open: callers race a timeout.
 */
export function offerToolSettings(
  endpointName: string,
  settings: ToolSettings,
): Promise<string[]> {
  pending.get(endpointName)?.settle([]);
  return new Promise((settle) => {
    pending.set(endpointName, { settings, settle });
    listeners.forEach((listener) => listener());
  });
}

export function claimToolSettings(endpointName: string): Offer | undefined {
  const offer = pending.get(endpointName);
  pending.delete(endpointName);
  return offer;
}

export function subscribeToToolSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function sameKind(current: unknown, offered: unknown): boolean {
  if (Array.isArray(current)) return Array.isArray(offered);
  if (current === null || current === undefined) {
    return ["string", "number", "boolean"].includes(typeof offered);
  }
  return typeof current === typeof offered && !Array.isArray(offered);
}

/** The offered settings a tool with `current` settings can take as they are. */
export function acceptedSettings(
  current: object,
  offered: ToolSettings,
): ToolSettings {
  return Object.fromEntries(
    Object.entries(offered).filter(
      ([name, value]) =>
        Object.hasOwn(current, name) &&
        sameKind((current as ToolSettings)[name], value),
    ),
  );
}
