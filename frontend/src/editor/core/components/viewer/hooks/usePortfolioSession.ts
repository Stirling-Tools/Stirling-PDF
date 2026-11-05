import { useCallback, useEffect, useState } from "react";
import { useDebouncedValue } from "@mantine/hooks";
import type { PdfAttachmentObject } from "@embedpdf/models";

import { readPortfolioMembers } from "@editor/utils/portfolioMembers";
import { isPdfFile } from "@editor/utils/fileUtils";

// Keeps a portfolio pinned while its members are read, so the panel outlives
// opening one. Members match by name; their file ids are assigned after the click.

export interface PortfolioSession {
  file: File;
  members: PdfAttachmentObject[];
}

/** Flicking through files would start a full parse for each one; the parse
 *  waits until a file has stayed in view. */
const SETTLE_MS = 300;

export function usePortfolioSession(viewedFile: File | null) {
  const [activeFile] = useDebouncedValue(viewedFile, SETTLE_MS);
  const [session, setSession] = useState<PortfolioSession | null>(null);
  const [activeMemberName, setActiveMemberName] = useState<string | null>(null);

  const endSession = useCallback(() => {
    setSession(null);
    setActiveMemberName(null);
  }, []);

  useEffect(() => {
    if (!activeFile) {
      if (session) endSession();
      return;
    }

    if (session) {
      if (activeFile === session.file) {
        setActiveMemberName(null);
        return;
      }
      const member = session.members.find((m) => m.name === activeFile.name);
      if (member) {
        setActiveMemberName(member.name);
        return;
      }
    }

    // Only a PDF can carry a /Collection, and reading the members costs a full
    // parse of the file's bytes, so never spend one on a member the viewer opened.
    if (!isPdfFile(activeFile)) {
      if (session) endSession();
      return;
    }

    let cancelled = false;
    void readPortfolioMembers(activeFile).then((members) => {
      if (cancelled) return;
      if (members) {
        setSession({ file: activeFile, members });
        setActiveMemberName(null);
      } else if (session) {
        endSession();
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeFile, session, endSession]);

  return { session, activeMemberName, endSession };
}
