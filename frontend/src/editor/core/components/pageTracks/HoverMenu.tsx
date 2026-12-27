import { useEffect, useRef, useState, type ReactNode } from "react";
import { Popover } from "@mantine/core";

/** Long enough to cross the gap from the button to the menu without it closing. */
const CLOSE_DELAY_MS = 200;

export interface HoverMenuControls {
  opened: boolean;
  toggle: () => void;
  close: () => void;
}

interface HoverMenuProps {
  /** The button the menu hangs from. */
  trigger: (menu: HoverMenuControls) => ReactNode;
  children: (menu: HoverMenuControls) => ReactNode;
  disabled?: boolean;
}

/** A small menu under a bar button, open while the pointer is over either. */
export function HoverMenu({
  trigger,
  children,
  disabled = false,
}: HoverMenuProps) {
  const [opened, setOpened] = useState(false);
  const closeTimer = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const open = () => {
    cancelClose();
    setOpened(true);
  };
  const close = () => {
    cancelClose();
    setOpened(false);
  };
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(close, CLOSE_DELAY_MS);
  };
  useEffect(() => cancelClose, []);

  const menu: HoverMenuControls = {
    opened,
    toggle: opened ? close : open,
    close,
  };

  return (
    <Popover
      opened={opened && !disabled}
      onChange={setOpened}
      position="bottom"
      withArrow
      shadow="md"
      offset={8}
    >
      <Popover.Target>
        <div
          style={{ display: "inline-flex" }}
          onMouseEnter={open}
          onMouseLeave={closeSoon}
        >
          {trigger(menu)}
        </div>
      </Popover.Target>
      <Popover.Dropdown onMouseEnter={open} onMouseLeave={closeSoon}>
        {children(menu)}
      </Popover.Dropdown>
    </Popover>
  );
}
