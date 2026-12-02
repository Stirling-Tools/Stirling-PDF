import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@editor/ui/Icon";
import { AiAura } from "@editor/components/chat/uiActions/AiAura";
import { aiPresence } from "@editor/components/chat/uiActions/aiPresence";
import "@editor/components/chat/uiActions/aiPresence.css";

const CAPTION_ROOM = 300; // px: the caption's max width plus its offset from the cursor

/**
 * Draws the assistant's presence over the whole app while it works the UI: an aura around the
 * window, and its cursor and caption. Never takes pointer events.
 */
export function AiPresenceLayer() {
  const presence = useSyncExternalStore(
    aiPresence.subscribe,
    aiPresence.getState,
  );

  return createPortal(
    <div className="ai-presence" aria-hidden="true">
      <AiAura active={presence.cursorVisible} />
      <div
        className={`ai-presence__cursor${presence.cursorVisible ? " ai-presence__cursor--on" : ""}`}
        style={{
          transform: `translate(${presence.cursorX}px, ${presence.cursorY}px)`,
          transitionDuration: `${presence.travelMs}ms, 300ms`,
        }}
      >
        <span key={presence.arrival} className="ai-presence__ripple" />
        <span className="ai-presence__orb">
          <Icon name="sparkles" size={14} />
        </span>
        {presence.caption && (
          <span
            key={presence.caption}
            className={`ai-presence__caption${presence.cursorX > window.innerWidth - CAPTION_ROOM ? " ai-presence__caption--left" : ""}`}
          >
            {presence.caption}
          </span>
        )}
      </div>
    </div>,
    document.body,
  );
}
