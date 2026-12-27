import { useCallback, useEffect, useState } from "react";
import type { PdfAttachmentObject } from "@embedpdf/models";

import {
  flattenAcrobatSignPortfolio,
  readPortfolioMembers,
  type AcrobatSignPortfolioPreview,
} from "@editor/utils/portfolioMembers";
import { isPdfFile } from "@editor/utils/fileUtils";

export const portfolioSources = new WeakMap<File, File>();

// Keeps a portfolio pinned while its members are read, so the panel outlives
// opening one. Members match by name; their file ids are assigned after the click.

export interface PortfolioSession {
  file: File;
  members: PdfAttachmentObject[];
  autoOpen: boolean;
}

const isSessionMember = (session: PortfolioSession, file: File) =>
  portfolioSources.has(file)
    ? portfolioSources.get(file) === session.file
    : !isPdfFile(file) && session.members.some((m) => m.name === file.name);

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
      if (isSessionMember(session, activeFile)) {
        setActiveMemberName(activeFile.name);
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

      // Acrobat Sign's cover asks for Acrobat; preview its embedded PDFs read-only.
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
        setSession({
          file: activeFile,
          members,
          autoOpen: !flattened.complete,
        });
        setActiveMemberName(null);
        setRendered({ source: activeFile, preview: flattened });
        setCheckedFile(activeFile);
        return;
      }

      setRendered((current) => (current ? null : current));
      setSession({ file: activeFile, members, autoOpen: true });
      setActiveMemberName(null);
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
      (!!activeFile && isSessionMember(session, activeFile)));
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
    autoOpen: session?.autoOpen ?? false,
    renderedFile: renderedPreview?.file ?? null,
    renderedPermissions: renderedPreview?.permissions,
    renderedMembersEncrypted: renderedPreview?.encrypted,
    preparing,
  };
}
