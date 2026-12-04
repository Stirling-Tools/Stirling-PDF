import type { AutomationConfig } from "@editor/types/automation";

/**
 * Hands an unsaved automation from outside the Automate tool (an AI-drafted one, say) to its
 * builder, where the user reviews and saves it. Nothing here persists the automation.
 *
 * At most one automation waits at a time: a newer offer replaces an unclaimed one. It is delivered
 * once, to whichever builder host is listening, or held until one starts listening.
 */

type BuilderHandler = (automation: AutomationConfig) => void;

let pending: AutomationConfig | null = null;
let handler: BuilderHandler | null = null;

export function offerAutomationToBuilder(automation: AutomationConfig): void {
  if (handler) {
    handler(automation);
    return;
  }
  pending = automation;
}

/**
 * Registers the builder host, delivering any automation already waiting. Returns the
 * unregister function; a later registration replaces this one.
 */
export function receiveAutomationsForBuilder(
  onAutomation: BuilderHandler,
): () => void {
  handler = onAutomation;
  const waiting = pending;
  pending = null;
  if (waiting) onAutomation(waiting);
  return () => {
    if (handler === onAutomation) handler = null;
  };
}
