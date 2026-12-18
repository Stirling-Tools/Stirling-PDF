import { useCallback, useEffect, useState } from "react";
import type { PdfAttachmentObject } from "@embedpdf/models";

import {
  flattenAcrobatSignPortfolio,
  readPortfolioMembers,
} from "@editor/utils/portfolioMembers";
import { isPdfFile } from "@editor/utils/fileUtils";

// Keeps a portfolio pinned while its members are read, so the panel outlives
// opening one. Members match by name; their file ids are assigned after the click.

export interface PortfolioSession {
  file: File;
  members: PdfAttachmentObject[];
}

export function usePortfolioSession(activeFile: File | null) {
  const [session, setSession] = useState<PortfolioSession | null>(null);
  const [activeMemberName, setActiveMemberName] = useState<string | null>(null);
  const [rendered, setRendered] = useState<{
    source: File;
    file: File;
  } | null>(null);

  const endSession = useCallback(() => {
    setSession(null);
    setActiveMemberName(null);
  }, []);

  useEffect(() => {
    if (!activeFile) {
      if (session) endSession();
      setRendered((current) => (current ? null : current));
      return;
    }

    if (!session && rendered?.source === activeFile) return;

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
      setRendered((current) => (current ? null : current));
      return;
    }

    let cancelled = false;
    void (async () => {
      const members = await readPortfolioMembers(activeFile);
      if (cancelled) return;
      if (!members) {
        if (session) endSession();
        setRendered((current) => (current ? null : current));
        return;
      }

      // Acrobat Sign's cover page asks for Acrobat; show its embedded PDFs as
      // a read-only preview instead of the portfolio panel.
      const flattened = await flattenAcrobatSignPortfolio(activeFile).catch(
        () => null,
      );
      if (cancelled) return;
      if (flattened) {
        if (session) endSession();
        setRendered({ source: activeFile, file: flattened });
        return;
      }

      setRendered((current) => (current ? null : current));
      setSession({ file: activeFile, members });
      setActiveMemberName(null);
    })();

    return () => {
      cancelled = true;
    };
  }, [activeFile, session, endSession, rendered?.source]);

  const renderedFile =
    rendered && activeFile === rendered.source ? rendered.file : null;

  return { session, activeMemberName, endSession, renderedFile };
}
