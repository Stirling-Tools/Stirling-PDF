import { useCallback, useEffect, useState } from "react";
import type { PdfAttachmentObject } from "@embedpdf/models";

import {
  flattenAcrobatSignPortfolio,
  readPortfolioMembers,
  type AcrobatSignPortfolioPreview,
} from "@editor/utils/portfolioMembers";
import { isPdfFile } from "@editor/utils/fileUtils";

// Keeps a portfolio pinned while its members are read, so the panel outlives
// opening one. Members match by name; their file ids are assigned after the click.

export interface PortfolioSession {
  file: File;
  members: PdfAttachmentObject[];
}

export function usePortfolioSession(
  activeFile: File | null,
  allowPreview = true,
) {
  const [session, setSession] = useState<PortfolioSession | null>(null);
  const [activeMemberName, setActiveMemberName] = useState<string | null>(null);
  const [rendered, setRendered] = useState<{
    source: File;
    preview: AcrobatSignPortfolioPreview;
  } | null>(null);
  const [checkedFile, setCheckedFile] = useState<File | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);

  const endSession = useCallback(() => {
    setSession(null);
    setActiveMemberName(null);
  }, []);

  useEffect(() => {
    if (!activeFile) {
      if (session) endSession();
      setRendered((current) => (current ? null : current));
      setCheckedFile(null);
      setAutoOpen(false);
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
      setAutoOpen(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      const members = await readPortfolioMembers(activeFile).catch(() => null);
      if (cancelled) return;
      if (!members) {
        if (session) endSession();
        setRendered((current) => (current ? null : current));
        setCheckedFile(activeFile);
        return;
      }

      // Acrobat Sign's cover page asks for Acrobat; show its embedded PDFs as
      // a read-only preview instead of the portfolio panel.
      const flattened = allowPreview
        ? await flattenAcrobatSignPortfolio(
            activeFile,
            controller.signal,
          ).catch(() => null)
        : null;
      if (cancelled) return;
      if (flattened) {
        // Keep the member list reachable through Attachments; auto-open it only
        // when the preview had to omit a member.
        setSession({ file: activeFile, members });
        setActiveMemberName(null);
        setAutoOpen(!flattened.complete);
        setRendered({ source: activeFile, preview: flattened });
        setCheckedFile(activeFile);
        return;
      }

      setRendered((current) => (current ? null : current));
      setSession({ file: activeFile, members });
      setActiveMemberName(null);
      setAutoOpen(true);
      setCheckedFile(activeFile);
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeFile, session, endSession, rendered?.source, allowPreview]);

  const renderedPreview =
    rendered && activeFile === rendered.source ? rendered.preview : null;
  const inActiveSession =
    !!session &&
    (activeFile === session.file ||
      session.members.some((member) => member.name === activeFile?.name));
  const preparing =
    !!activeFile &&
    isPdfFile(activeFile) &&
    renderedPreview === null &&
    !inActiveSession &&
    checkedFile !== activeFile;

  return {
    session,
    activeMemberName,
    endSession,
    autoOpen,
    renderedFile: renderedPreview?.file ?? null,
    renderedPermissions: renderedPreview?.permissions,
    renderedMembersEncrypted: renderedPreview?.encrypted,
    preparing,
  };
}
