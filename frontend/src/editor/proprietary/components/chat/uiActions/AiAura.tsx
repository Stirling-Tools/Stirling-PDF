import { useEffect, useState } from "react";
import "@editor/components/chat/uiActions/aiAura.css";

/** How long the breath out runs before the layers stop animating. Matches the CSS transition. */
const CLOSE_MS = 1100;

type AuraState = "idle" | "open" | "closing";

/** The glow around the window: breathes in when `active` turns on and out when it turns off. */
export function AiAura({ active }: { active: boolean }) {
  const [state, setState] = useState<AuraState>("idle");

  useEffect(() => {
    if (active) {
      setState("open");
      return;
    }
    setState((current) => (current === "idle" ? "idle" : "closing"));
    const timer = window.setTimeout(() => setState("idle"), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [active]);

  return (
    <div className={`ai-aura ai-aura--${state}`}>
      <span className="ai-aura__haze" />
      <span className="ai-aura__bloom">
        <span className="ai-aura__band" />
      </span>
      <span className="ai-aura__ring">
        <span className="ai-aura__band" />
      </span>
    </div>
  );
}
