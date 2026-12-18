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
  const [checkedFile, setCheckedFile] = useState<File | null>(null);

  const endSession = useCallback(() => {
    setSession(null);
    setActiveMemberName(null);
  }, []);

  useEffect(() => {
    if (!activeFile) {
      if (session) endSession();
      setRendered((current) => (current ? null : current));
      setCheckedFile(null);
      return;
    }

    if (!session && rendered?.source === activeFile) {
      setCheckedFile(activeFile);
      return;
    }

    if (session) {
      if (activeFile === session.file) {
        setActiveMemberName(null);
        setCheckedFile(activeFile);
        return;
      }
      const member = session.members.find((m) => m.name === activeFile.name);
      if (member) {
        setActiveMemberName(member.name);
        setCheckedFile(activeFile);
        return;
      }
    }

    // Only a PDF can carry a /Collection, and reading the members costs a full
    // parse of the file's bytes, so never spend one on a member the viewer opened.
    if (!isPdfFile(activeFile)) {
      if (session) endSession();
      setRendered((current) => (current ? null : current));
      setCheckedFile(activeFile);
      return;
    }

    let cancelled = false;
    void (async () => {
      const members = await readPortfolioMembers(activeFile);
      if (cancelled) return;
      if (!members) {
        if (session) endSession();
        setRendered((current) => (current ? null : current));
        setCheckedFile(activeFile);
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
        setCheckedFile(activeFile);
        return;
      }

      setRendered((current) => (current ? null : current));
      setSession({ file: activeFile, members });
      setActiveMemberName(null);
      setCheckedFile(activeFile);
    })();

    return () => {
      cancelled = true;
    };
  }, [activeFile, session, endSession, rendered?.source]);

  const renderedFile =
    rendered && activeFile === rendered.source ? rendered.file : null;
  const inActiveSession =
    !!session &&
    (activeFile === session.file ||
      session.members.some((member) => member.name === activeFile?.name));
  const preparing =
    !!activeFile &&
    isPdfFile(activeFile) &&
    renderedFile === null &&
    !inActiveSession &&
    checkedFile !== activeFile;

  return { session, activeMemberName, endSession, renderedFile, preparing };
}
