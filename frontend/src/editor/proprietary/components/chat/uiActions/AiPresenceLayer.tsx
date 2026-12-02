import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@editor/ui/Icon";
import { aiPresence } from "@editor/components/chat/uiActions/aiPresence";
import "@editor/components/chat/uiActions/aiPresence.css";

const CAPTION_ROOM = 300; // px: the caption's max width plus its offset from the cursor

/**
 * Draws the assistant's presence over the whole app: an aura around the window while it thinks,
 * and its cursor, caption and sheens while it works the UI. Never takes pointer events.
 */
export function AiPresenceLayer({ thinking }: { thinking: boolean }) {
  const presence = useSyncExternalStore(
    aiPresence.subscribe,
    aiPresence.getState,
  );

  return createPortal(
    <div className="ai-presence" aria-hidden="true">
      <div
        className={`ai-presence__aura${thinking || presence.cursorVisible ? " ai-presence__aura--on" : ""}`}
      />
      {presence.sheens.map((sheen) => (
        <div
          key={sheen.id}
          className="ai-presence__sheen"
          style={{
            top: sheen.rect.top,
            left: sheen.rect.left,
            width: sheen.rect.width,
            height: sheen.rect.height,
          }}
        />
      ))}
      <div
        className={`ai-presence__cursor${presence.cursorVisible ? " ai-presence__cursor--on" : ""}`}
        style={{
          transform: `translate(${presence.cursorX}px, ${presence.cursorY}px)`,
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
