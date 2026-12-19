import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@mantine/core";
import { Banner } from "@editor/ui/Banner";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { Select } from "@editor/ui/Select";
import { Spinner } from "@editor/ui/Spinner";
import { downloadFile } from "@editor/services/downloadService";
import { ToolPanelFooter } from "@editor/components/tools/ToolPanelFooter";
import { AccessibilityReportView } from "@editor/components/tools/checkAccessibility/AccessibilityReportView";
import { ReportLanguageField } from "@editor/components/tools/checkAccessibility/ReportLanguageField";
import { ReportTitleField } from "@editor/components/tools/checkAccessibility/ReportTitleField";
import {
  ConformanceClaimContext,
  ConformanceClaimField,
} from "@editor/components/tools/checkAccessibility/ConformanceClaimFix";
import {
  MarkedTaggedContext,
  MarkedTaggedField,
  type CheckedFileMarkedTagged,
} from "@editor/components/tools/checkAccessibility/MarkedTaggedFix";
import {
  useCheckedFileClaim,
  type CheckedFileClaim,
} from "@editor/hooks/tools/checkAccessibility/useConformanceClaimControl";
import {
  TabOrderContext,
  type CheckedFileTabOrder,
} from "@editor/hooks/tools/checkAccessibility/useTabOrderControl";
import {
  DocumentTitleContext,
  type CheckedFileTitle,
} from "@editor/hooks/tools/checkAccessibility/useDocumentTitleFix";
import { reviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";
import {
  FontEmbeddingContext,
  type CheckedFileFonts,
} from "@editor/hooks/tools/checkAccessibility/useFontEmbeddingFix";
import { reviewFontEmbedding } from "@editor/tools/pdfTextEditor/store/reviewFontEmbedding";
import type { CheckAccessibilityOperationHook } from "@editor/hooks/tools/checkAccessibility/useCheckAccessibilityOperation";
import { createAccessibilityReportPdf } from "@editor/hooks/tools/checkAccessibility/accessibilityReportPdf";
import {
  assessAccessibilityReport,
  categoryOf,
  type AccessibilityCategoryId,
} from "@editor/utils/accessibilityAssessment";
import {
  isIssueFix,
  reportFocus,
  useReportFocus,
  type ReportControl,
  type ReportField,
} from "@editor/hooks/tools/checkAccessibility/reportFocus";
import {
  ReportRevealContext,
  type ReportReveal,
} from "@editor/hooks/tools/checkAccessibility/useReportReveal";
import { resultLabel } from "@editor/utils/accessibilityReportContent";
import type { FileId } from "@editor/types/file";
import {
  fixTargetFor,
  hasUntaggedContent,
  profilePart,
  type AccessibilityFixTarget,
} from "@editor/utils/accessibilityFixes";
import type {
  AccessibilityReport,
  AccessibilityReportEntry,
} from "@editor/types/checkAccessibility";
import "@editor/components/tools/checkAccessibility/CheckAccessibility.css";
import {
  AccessibilityFixContext,
  FixInDocumentButton,
  TagEverythingButton,
  UntaggedContentContext,
  type AccessibilityFixFn,
} from "@editor/components/tools/checkAccessibility/AccessibilityFix";
import { useViewer } from "@editor/contexts/ViewerContext";
import { useAllFiles } from "@editor/contexts/FileContext";
import { useNavigationActions } from "@editor/contexts/NavigationContext";
import {
  reviewMode,
  useReviewMode,
} from "@editor/tools/pdfTextEditor/store/reviewMode";
import { useReviewAvailable } from "@editor/tools/pdfTextEditor/hooks/useEditOrReview";
import { reviewPanelSlot } from "@editor/tools/pdfTextEditor/store/reviewPanelSlot";

const NO_TICKS: ReadonlySet<number> = new Set();

/** The area reportFixes shows each field under: must match it. */
const FIELD_AREA: Record<ReportField, AccessibilityCategoryId> = {
  documentTitle: "metadata",
  language: "language",
  conformanceClaim: "metadata",
  markedTagged: "metadata",
};

interface AccessibilityResultsProps {
  operation: CheckAccessibilityOperationHook;
  /** Falls back to the first report when this file is not in the run. */
  selectedFileId: FileId | null;
  onSelectFile: (fileId: FileId) => void;
}

export function AccessibilityResults({
  operation,
  selectedFileId,
  onSelectFile,
}: AccessibilityResultsProps) {
  const { t, i18n } = useTranslation();
  const { results, isLoading, status } = operation;
  const { setActiveFileId } = useViewer();
  const { actions: navigationActions } = useNavigationActions();
  const reviewAvailable = useReviewAvailable();
  const { reviewing, editingReadingOrder } = useReviewMode();

  const options = useMemo(
    () =>
      results.map((entry) => ({
        value: entry.fileId,
        label: entry.report
          ? `${entry.fileName} - ${resultLabel(t, assessAccessibilityReport(entry.report).result)}`
          : `${entry.fileName} - ${t("checkAccessibility.fileFailed", "failed")}`,
      })),
    [results, t],
  );

  const [manualTicks, setManualTicks] = useState<
    Partial<Record<FileId, ReadonlySet<number>>>
  >({});
  // A new run starts a new checklist, except for a file's saved version: the
  // manual checks are the user's judgment of the document, which a save keeps.
  const { fileStubs } = useAllFiles();
  const stubs = useRef(fileStubs);
  useEffect(() => {
    stubs.current = fileStubs;
  }, [fileStubs]);
  useEffect(() => {
    if (!isLoading) return;
    setManualTicks((current) => {
      const kept: Partial<Record<FileId, ReadonlySet<number>>> = {};
      for (const stub of stubs.current) {
        const ticks = stub.parentFileId && current[stub.parentFileId];
        if (ticks) kept[stub.id] = ticks;
      }
      return kept;
    });
  }, [isLoading]);
  const toggleManual = (fileId: FileId, index: number) =>
    setManualTicks((current) => {
      const next = new Set(current[fileId]);
      if (!next.delete(index)) next.add(index);
      return { ...current, [fileId]: next };
    });

  const [buildingPdf, setBuildingPdf] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);

  const downloadReportPdf = async (entry: AccessibilityReportEntry) => {
    setBuildingPdf(true);
    setDownloadFailed(false);
    try {
      const pdf = await createAccessibilityReportPdf(
        entry,
        t,
        manualTicks[entry.fileId] ?? NO_TICKS,
        i18n.language,
      );
      await downloadFile({ data: pdf, filename: pdf.name });
    } catch (error) {
      console.warn("[checkAccessibility] PDF report failed", error);
      setDownloadFailed(true);
    } finally {
      setBuildingPdf(false);
    }
  };

  const selected =
    results.find((entry) => entry.fileId === selectedFileId) ?? results[0];
  const claim = useCheckedFileClaim(
    selected?.fileId ?? null,
    selected?.report ?? null,
    onSelectFile,
  );
  const reveal = useRequestedControl(
    results,
    isLoading,
    selected?.fileId ?? null,
    onSelectFile,
  );

  const liveSlot = <div ref={reviewPanelSlot.attach} className="a11y-live" />;
  // The review's reading order takes the whole panel, and outlasts the re-check a save starts.
  if (reviewing && editingReadingOrder) {
    return (
      <div className="a11y-results" data-testid="a11y-results">
        {liveSlot}
      </div>
    );
  }

  if (!selected) {
    return isLoading ? (
      <div className="a11y-loading">
        <Spinner size="sm" />
        <span>{status}</span>
      </div>
    ) : null;
  }

  const openInReview = (
    target: AccessibilityFixTarget | null,
    page?: number,
    autoTag = false,
    marked?: boolean,
  ) => {
    reviewMode.set({
      reviewing: true,
      startAt: target && {
        fileId: selected.fileId,
        pageIndex: (page ?? 1) - 1,
        target,
        autoTag,
        marked,
      },
    });
    setActiveFileId(selected.fileId);
    navigationActions.setWorkbench("viewer");
  };
  const fixInDocument: AccessibilityFixFn = (target, page) =>
    openInReview(target, page);
  const untaggedLeft =
    !!selected.report && hasUntaggedContent(selected.report.issues);
  const markedTagged: CheckedFileMarkedTagged | null =
    reviewAvailable && selected.report
      ? {
          fileId: selected.fileId,
          marked: !selected.report.issues.some(
            (issue) => fixTargetFor(issue) === "markedTagged",
          ),
          editable: !selected.report.summary.encrypted,
          request: (marked) =>
            openInReview("markedTagged", undefined, false, marked),
        }
      : null;
  const tabOrder: CheckedFileTabOrder | null =
    reviewAvailable && selected.report
      ? {
          fileId: selected.fileId,
          followsStructure: !selected.report.issues.some(
            (issue) => fixTargetFor(issue) === "tabOrder",
          ),
          editable: !selected.report.summary.encrypted,
          request: () => openInReview("tabOrder"),
        }
      : null;
  const requestTitle = (title: string | null) => {
    reviewDocumentTitle.set({
      requested: { fileId: selected.fileId, title },
    });
    openInReview(null);
  };
  const documentTitle: CheckedFileTitle | null =
    reviewAvailable && selected.report
      ? {
          fileId: selected.fileId,
          title: selected.report.summary.title ?? null,
          editable: !selected.report.summary.encrypted,
          request: requestTitle,
        }
      : null;
  const fonts: CheckedFileFonts | null =
    reviewAvailable && selected.report
      ? {
          fileId: selected.fileId,
          editable: !selected.report.summary.encrypted,
          request: () => {
            reviewFontEmbedding.set({ requested: selected.fileId });
            openInReview(null);
          },
        }
      : null;
  const reportFixes = (report: AccessibilityReport) => {
    const part = profilePart(report.profile);
    return {
      language: (
        <ReportLanguageField
          fileId={selected.fileId}
          report={report}
          onOpenInReview={() => openInReview(null)}
        />
      ),
      metadata: (
        <>
          <ReportTitleField
            fileId={selected.fileId}
            report={report}
            onOpenInReview={() => openInReview(null)}
          />
          {part !== null && <ConformanceClaimField part={part} />}
          <MarkedTaggedField untaggedLeft={untaggedLeft} />
        </>
      ),
    };
  };
  const passing =
    !!selected.report &&
    assessAccessibilityReport(selected.report).result === "pass";
  // A file the check could not read can still be tagged: the review reads it itself.
  const tagEverything = reviewAvailable && !passing && (
    <TagEverythingButton
      className="a11y-actions__cta"
      onTag={() => openInReview("untagged", undefined, true)}
    />
  );
  const downloadLabel = t(
    "checkAccessibility.download",
    "Download accessibility report",
  );

  return (
    <ReportFixProviders
      reveal={reveal}
      fix={reviewAvailable ? fixInDocument : null}
      untaggedLeft={untaggedLeft}
      markedTagged={markedTagged}
      tabOrder={tabOrder}
      documentTitle={documentTitle}
      fonts={fonts}
      claim={reviewAvailable ? claim : null}
    >
      {/* Holds focus from the review card, which can open after the report
          has focused a control the search asked for. */}
      <div className="a11y-results" data-testid="a11y-results" data-holds-focus>
        {(results.length > 1 || isLoading) && (
          <div className="a11y-picker">
            <Select
              aria-label={t("checkAccessibility.pickFile", "Show results for")}
              options={options}
              value={selected.fileId}
              onChange={(value) => {
                const entry = results.find((item) => item.fileId === value);
                if (entry) onSelectFile(entry.fileId);
              }}
              allowDeselect={false}
              searchable={results.length > 6}
            />
            {isLoading && (
              <div className="a11y-loading">
                <Spinner size="sm" />
                <span>{status}</span>
              </div>
            )}
          </div>
        )}

        {selected.report ? (
          <AccessibilityReportView
            key={selected.fileId}
            report={selected.report}
            manualTicked={manualTicks[selected.fileId] ?? NO_TICKS}
            fixes={reviewAvailable ? reportFixes(selected.report) : undefined}
            live={liveSlot}
            onToggleManual={(index) => toggleManual(selected.fileId, index)}
            onSetAllManual={(done) =>
              setManualTicks((current) => ({
                ...current,
                [selected.fileId]: new Set(
                  done
                    ? selected.report?.humanChecks.map((_, index) => index)
                    : [],
                ),
              }))
            }
          />
        ) : (
          <Banner
            tone="danger"
            title={t(
              "checkAccessibility.error.fileTitle",
              "This file could not be checked",
            )}
            description={selected.error}
          />
        )}

        {!isLoading && (selected.report || tagEverything) && (
          <ToolPanelFooter>
            <div className="a11y-footer">
              {downloadFailed && (
                <Banner
                  tone="danger"
                  title={t(
                    "checkAccessibility.error.download",
                    "The accessibility report could not be created. Try again.",
                  )}
                  onDismiss={() => setDownloadFailed(false)}
                />
              )}
              <div className="a11y-actions">
                {selected.report && (
                  <FixInDocumentButton
                    className="a11y-actions__cta"
                    passing={passing}
                  />
                )}
                {tagEverything}
                {/* Alone, the download is the report's only action and keeps its label. */}
                {selected.report && !reviewAvailable && (
                  <Button
                    fullWidth
                    loading={buildingPdf}
                    leftSection={<Icon name="download" size={16} />}
                    onClick={() => void downloadReportPdf(selected)}
                    data-testid="a11y-download-report"
                  >
                    {downloadLabel}
                  </Button>
                )}
                {selected.report && reviewAvailable && (
                  <Tooltip label={downloadLabel}>
                    <Button
                      variant="secondary"
                      aria-label={downloadLabel}
                      loading={buildingPdf}
                      leftSection={<Icon name="download" size={16} />}
                      onClick={() => void downloadReportPdf(selected)}
                      data-testid="a11y-download-report"
                    />
                  </Tooltip>
                )}
              </div>
            </div>
          </ToolPanelFooter>
        )}
      </div>
    </ReportFixProviders>
  );
}

/**
 * Takes up a control the search asked for: shows its file's result, then
 * reveals the control for one commit. A request for a file the run did not
 * cover, or could not check, is dropped once the run ends.
 */
function useRequestedControl(
  results: AccessibilityReportEntry[],
  isLoading: boolean,
  selectedFileId: FileId | null,
  onSelectFile: (fileId: FileId) => void,
): ReportReveal | null {
  const request = useReportFocus();
  const [reveal, setReveal] = useState<ReportReveal | null>(null);
  // After the commit that brought it, whose effects have shown the control: a
  // section or control mounting later must not take it as a new request.
  useEffect(() => {
    if (reveal) setReveal(null);
  }, [reveal]);
  useEffect(() => {
    if (!request) return;
    const entry = results.find((item) => item.fileId === request.fileId);
    if (!entry?.report) {
      // No results yet means the run has not started.
      if (!isLoading && results.length > 0) reportFocus.set(null);
      return;
    }
    if (selectedFileId !== entry.fileId) {
      onSelectFile(entry.fileId);
      return;
    }
    reportFocus.set(null);
    const area = controlArea(request.control, entry.report);
    if (!area) return;
    // The reading order takes the report's place.
    if (reviewMode.get().editingReadingOrder)
      reviewMode.set({ editingReadingOrder: false });
    setReveal({ control: request.control, area });
  }, [request, results, isLoading, selectedFileId, onSelectFile]);
  return reveal;
}

/** The area holding `control`; null for an issue's fix the report does not raise. */
function controlArea(
  control: ReportControl,
  report: AccessibilityReport,
): AccessibilityCategoryId | null {
  if (!isIssueFix(control)) return FIELD_AREA[control];
  const issue = report.issues.find((item) => fixTargetFor(item) === control);
  return issue ? categoryOf(issue) : null;
}

/** What the report's fixes read about its file. */
function ReportFixProviders({
  reveal,
  fix,
  untaggedLeft,
  markedTagged,
  tabOrder,
  documentTitle,
  fonts,
  claim,
  children,
}: {
  reveal: ReportReveal | null;
  fix: AccessibilityFixFn | null;
  untaggedLeft: boolean;
  markedTagged: CheckedFileMarkedTagged | null;
  tabOrder: CheckedFileTabOrder | null;
  documentTitle: CheckedFileTitle | null;
  fonts: CheckedFileFonts | null;
  claim: CheckedFileClaim | null;
  children: ReactNode;
}) {
  return (
    <ReportRevealContext.Provider value={reveal}>
      <AccessibilityFixContext.Provider value={fix}>
        <UntaggedContentContext.Provider value={untaggedLeft}>
          <MarkedTaggedContext.Provider value={markedTagged}>
            <TabOrderContext.Provider value={tabOrder}>
              <DocumentTitleContext.Provider value={documentTitle}>
                <FontEmbeddingContext.Provider value={fonts}>
                  <ConformanceClaimContext.Provider value={claim}>
                    {children}
                  </ConformanceClaimContext.Provider>
                </FontEmbeddingContext.Provider>
              </DocumentTitleContext.Provider>
            </TabOrderContext.Provider>
          </MarkedTaggedContext.Provider>
        </UntaggedContentContext.Provider>
      </AccessibilityFixContext.Provider>
    </ReportRevealContext.Provider>
  );
}
