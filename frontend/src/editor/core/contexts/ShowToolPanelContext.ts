import { createContext } from "react";

/**
 * Brings the tool panel into view on a phone, where it and the workbench are
 * separate slides. Does nothing in layouts that show both at once.
 */
export const ShowToolPanelContext = createContext<() => void>(() => undefined);
