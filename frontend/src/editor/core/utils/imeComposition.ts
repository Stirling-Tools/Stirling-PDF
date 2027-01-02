import type React from "react";

// Safari reports composition as finished before this keydown, so keyCode 229 is the only remaining signal.
export function isImeComposing(event: React.KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}
