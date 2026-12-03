import type { ReactNode } from "react";

export interface TooltipTip {
  title?: string;
  /** Body copy. JSX is allowed; arbitrary HTML strings are not parsed. */
  description?: ReactNode;
  bullets?: ReactNode[];
  body?: ReactNode;
}

export interface TooltipContent {
  header?: {
    title: string;
  };
  tips?: TooltipTip[];
  content?: ReactNode;
}

/**
 * Help behind a tool step's or tool title's (i), opened beside the sidebar. The
 * header is required: it is the panel's title bar, and without it the panel is a
 * bare list that does not say what it explains.
 */
export interface SidebarTooltipContent {
  header: {
    title: string;
    logo?: React.ReactNode;
  };
  tips?: TooltipTip[];
  content?: React.ReactNode;
}
