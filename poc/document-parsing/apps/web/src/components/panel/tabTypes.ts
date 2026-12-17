import type { Box, StirlingDocument } from "../../types";

export interface JumpTarget {
  page: number;
  box?: Box;
  blockId?: string;
}

export interface TabProps {
  doc: StirlingDocument;
  fileBase: string;
  selectedId: string | null;
  onJump: (t: JumpTarget) => void;
}

export function jumpToBlock(doc: StirlingDocument, id: string, onJump: (t: JumpTarget) => void): boolean {
  const b = doc.blocks.find((x) => x.id === id);
  if (b) onJump({ page: b.page, box: b.box, blockId: b.id });
  return !!b;
}
