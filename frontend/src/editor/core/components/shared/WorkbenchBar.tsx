import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { pdfAllows } from "@editor/services/pdfPermissions";

import { purview } from "@editor/services/purview";
import { usePurviewRevision } from "@editor/hooks/useRightsManagedPdf";
import { PdfPermissionFlag } from "@embedpdf/models";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Icon } from "@editor/ui/Icon";
import {
  clearFilesPageReturnRoute,
  getFilesPageReturnRoute,
  subscribeFilesPageReturnRoute,
} from "@editor/components/filesPage/filesPageReturnRoute";
import { useWorkbenchBar } from "@editor/contexts/WorkbenchBarContext";
import {
  useAllFiles,
  useFileSelection,
  useFileActions,
} from "@editor/contexts/FileContext";
import { useFileActionTerminology } from "@editor/hooks/useFileActionTerminology";
import { useFileActionIcons } from "@editor/hooks/useFileActionIcons";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import { ViewerContext, useViewer } from "@editor/contexts/ViewerContext";
import { WorkbenchType, isBaseWorkbench } from "@editor/types/workbench";
import SuperSearch from "@editor/components/shared/superSearch/SuperSearch";
import { useEditorSearchScopes } from "@editor/hooks/useSuperSearch";
import { useTitleBarStrip } from "@editor/contexts/TitleBarStripContext";
import ViewerShareButton from "@editor/components/viewer/ViewerShareButton";
import { useSharingEnabled } from "@editor/hooks/useSharingEnabled";
import { usePolicyFileBadges } from "@editor/hooks/usePolicyFileBadges";
import {
  POLICY_IN_FLIGHT_STATUSES,
  usePolicyRuns,
} from "@editor/components/policies/policyRunStore";
import {
  WorkbenchBarButtonConfig,
  WorkbenchBarRenderContext,
  WorkbenchBarSection,
} from "@editor/types/workbenchBar";
import WorkbenchBarDesktopActions from "@editor/components/shared/workbenchBar/WorkbenchBarDesktopActions";
import WorkbenchBarMobileActions from "@editor/components/shared/workbenchBar/WorkbenchBarMobileActions";
import WorkbenchBarToolbarHandle from "@editor/components/shared/workbenchBar/WorkbenchBarToolbarHandle";
import { renderWithTooltip } from "@editor/components/shared/workbenchBar/workbenchBarTooltip";
import { WorkbenchBarActionsProps } from "@editor/components/shared/workbenchBar/types";
import { useIsMobile, useIsPhone } from "@editor/hooks/useIsMobile";
import "@editor/components/shared/WorkbenchBar.css";
import { NotificationBell } from "@editor/components/notifications/NotificationBell";
import { useWorkbenchSave } from "@editor/hooks/useWorkbenchSave";
import { useSaveButton } from "@editor/components/shared/workbenchBar/useSaveButton";
import { useCloseViewerDocument } from "@editor/components/viewer/useCloseViewerDocument";
import { useIsFullscreenExpanded } from "@editor/components/tools/FullscreenToolPanel";

const SECTION_ORDER: WorkbenchBarSection[] = ["top", "middle", "bottom"];

interface ViewOption {
  value: WorkbenchType;
  label: string;
  icon: React.ReactNode;
}

interface WorkbenchBarProps {
  currentView: WorkbenchType;
  setCurrentView: (view: WorkbenchType) => void;
  hasFiles: boolean;
}

export default function WorkbenchBar({
  currentView,
  setCurrentView,
  hasFiles,
}: WorkbenchBarProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const strip = useTitleBarStrip();
  const searchScopes = useEditorSearchScopes();
  const returnRoute = useSyncExternalStore(
    subscribeFilesPageReturnRoute,
    getFilesPageReturnRoute,
    () => null,
  );
  const handleBackToFiles = useCallback(() => {
    if (!returnRoute) return;
    const target = returnRoute.route;
    clearFilesPageReturnRoute();
    navigate(target);
  }, [returnRoute, navigate]);
  const { buttons, actions, allButtonsDisabled, viewFileActions } =
    useWorkbenchBar();
  const { customWorkbenchViews } = useToolWorkflow();
  const isCustomView = !isBaseWorkbench(currentView);

  // Which view's label is expanded, held back until the new view has mounted
  const [openView, setOpenView] = useState(currentView);
  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(() => setOpenView(currentView), {
        timeout: 400,
      });
      return () => window.cancelIdleCallback?.(id);
    }
    const frame = requestAnimationFrame(() => setOpenView(currentView));
    return () => cancelAnimationFrame(frame);
  }, [currentView]);

  // Publish each view label's natural width as --view-label-w so the open width
  // animates to an exact length (see WorkbenchBar.css). A ResizeObserver keeps
  // it current across font load, zoom and language change.
  const labelSizeObserver = useMemo(
    () =>
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            for (const entry of entries) {
              const span = entry.target;
              if (span instanceof HTMLElement) {
                span.parentElement?.style.setProperty(
                  "--view-label-w",
                  `${Math.ceil(span.getBoundingClientRect().width)}px`,
                );
              }
            }
          }),
    [],
  );
  useEffect(() => () => labelSizeObserver?.disconnect(), [labelSizeObserver]);
  const measureViewLabel = useCallback(
    (span: HTMLSpanElement | null) => {
      if (!span) return;
      span.parentElement?.style.setProperty(
        "--view-label-w",
        `${Math.ceil(span.getBoundingClientRect().width)}px`,
      );
      labelSizeObserver?.observe(span);
    },
    [labelSizeObserver],
  );
  const disableForFullscreen = useIsFullscreenExpanded();
  const terminology = useFileActionTerminology();
  const icons = useFileActionIcons();
  const { sharingEnabled } = useSharingEnabled();
  const viewerContext = React.useContext(ViewerContext);
  const isMobile = useIsMobile();
  // Below this width the rail, and the bell it carries, is hidden.
  const isPhone = useIsPhone();
  const [mobileToolsExpanded, setMobileToolsExpanded] = useState(false);

  const { selectedFileIds } = useFileSelection();
  const { actions: fileActions } = useFileActions();
  const { files: activeFiles } = useAllFiles();
  const { activeFileId } = useViewer();
  const policyFileBadges = usePolicyFileBadges();
  const workbenchSave = useWorkbenchSave();
  // Block print/export while any file the export would touch is under active
  // policy enforcement.
  const enforcingFileId = workbenchSave.targetIds.find((id) =>
    (policyFileBadges.get(id) ?? []).some((p) => p.enforcing),
  );
  const policyEnforcing = enforcingFileId != null;
  const policyRuns = usePolicyRuns();
  const enforcingRun = policyEnforcing
    ? policyRuns.find(
        (r) =>
          r.fileId === enforcingFileId &&
          (POLICY_IN_FLIGHT_STATUSES as readonly string[]).includes(r.status),
      )
    : undefined;
  const enforcingProgress =
    enforcingRun?.currentStep != null && enforcingRun.stepCount
      ? Math.round((enforcingRun.currentStep / enforcingRun.stepCount) * 100)
      : undefined;
  const totalItems = activeFiles.length;
  const selectedCount = selectedFileIds.length;

  // Registered into the bar's own row rather than the tool row below it. Already
  // sorted by order when registered.
  const barRowButtons = useMemo(
    () =>
      buttons.filter((btn) => btn.section === "bar" && (btn.visible ?? true)),
    [buttons],
  );

  // Beside the view switcher rather than among the actions: what the view is showing
  // reads as part of the view, not as something to do to it.
  const barLeadButtons = useMemo(
    () =>
      buttons.filter(
        (btn) => btn.section === "bar-lead" && (btn.visible ?? true),
      ),
    [buttons],
  );

  // Pinned to the tool row's edges, clear of the centred lanes.
  const rowStartButtons = useMemo(
    () =>
      buttons.filter(
        (btn) => btn.section === "row-start" && (btn.visible ?? true),
      ),
    [buttons],
  );
  const rowEndButtons = useMemo(
    () =>
      buttons.filter(
        (btn) => btn.section === "row-end" && (btn.visible ?? true),
      ),
    [buttons],
  );

  const sectionsWithButtons = useMemo(() => {
    return SECTION_ORDER.map((section) => {
      const sectionButtons = buttons.filter(
        (btn) => (btn.section ?? "top") === section && (btn.visible ?? true),
      );
      return { section, buttons: sectionButtons };
    }).filter((entry) => entry.buttons.length > 0);
  }, [buttons]);

  const saveButton = useSaveButton({
    saver: workbenchSave.saver,
    targets: workbenchSave.targetStubs,
    singleFile: currentView === "viewer",
    onSaveLocalCopy: () => void workbenchSave.saveCopy(),
    fileFor: workbenchSave.viewerFileFor,
  });

  usePurviewRevision();
  const printAccess = usePdfAccess(activeFileId);
  const canPrint =
    pdfAllows(printAccess, PdfPermissionFlag.Print) &&
    pdfAllows(printAccess, PdfPermissionFlag.PrintHighQuality);
  const printDisabledReason =
    printAccess?.encrypted && !canPrint
      ? purview()?.getOpenedRightsManagedPdf(activeFileId)
        ? t(
            "rightsManagedPdf.printNotAllowed",
            "Your Microsoft Purview permissions do not allow printing this PDF.",
          )
        : pdfAllows(printAccess, PdfPermissionFlag.Print)
          ? t(
              "encryptedPdfUnlock.lowQualityPrintUnsupported",
              "This PDF allows low-quality printing only, which this viewer does not support.",
            )
          : t(
              "encryptedPdfUnlock.printRestricted",
              "Printing is restricted. Verify permissions in Manage protection.",
            )
      : undefined;
  const downloadDisabledReason =
    currentView === "viewer" &&
    purview()?.rightsManagedSaveBlocked(activeFileId)
      ? t(
          "rightsManagedPdf.saveNotAllowed",
          "Your Microsoft Purview permissions do not allow saving a copy of this PDF.",
        )
      : undefined;
  const handlePrint = useCallback(() => {
    viewerContext?.printActions?.print?.();
  }, [viewerContext]);

  const closeViewerDocument = useCloseViewerDocument();
  const handleClose = useCallback(async () => {
    if (viewFileActions?.onClose) {
      viewFileActions.onClose();
    } else if (currentView === "fileEditor" || currentView === "pageEditor") {
      await fileActions.clearAllFiles();
    } else if (currentView === "viewer") {
      await closeViewerDocument();
    }
  }, [currentView, viewFileActions, fileActions, closeViewerDocument]);

  const downloadTooltip = useMemo(() => {
    if (currentView === "viewer") return terminology.download;
    if (selectedCount > 0) return terminology.downloadSelected;
    return terminology.downloadAll;
  }, [currentView, selectedCount, t, terminology]);

  const actionsDisabled =
    totalItems === 0 || allButtonsDisabled || disableForFullscreen;

  // Shared by the mobile overflow menu and the desktop icon cluster so the two
  // stay in step; each renders the same actions in its own shape.
  const globalActionProps: WorkbenchBarActionsProps = {
    currentView,
    // Save, Save As and Close act on an open document. The library has none: it
    // lists files, and opening one is what the other views are for.
    showsFileActions: !isCustomView && currentView !== "myFiles",
    actionsDisabled,
    policyEnforcing,
    downloadLabel: saveButton.label ?? downloadTooltip,
    downloadIconName: saveButton.icon ?? icons.download,
    downloadUnsaved: saveButton.unsaved,
    saveMenu: saveButton.menu,
    onPrint: canPrint ? handlePrint : undefined,
    printDisabledReason,
    downloadDisabledReason,
    onExport: () => void workbenchSave.save(),
    onClose: handleClose,
  };

  const toggleMobileTools = useCallback(
    () => setMobileToolsExpanded((v) => !v),
    [],
  );

  const renderButton = useCallback(
    (btn: WorkbenchBarButtonConfig) => {
      const action = actions[btn.id];
      const disabled = Boolean(
        btn.disabled || allButtonsDisabled || disableForFullscreen,
      );
      const isActive = Boolean(btn.active);

      const triggerAction = () => {
        if (!disabled) action?.();
      };

      if (btn.render) {
        const context: WorkbenchBarRenderContext = {
          id: btn.id,
          disabled,
          allButtonsDisabled,
          action,
          triggerAction,
          active: isActive,
        };
        return btn.render(context) ?? null;
      }

      if (!btn.icon) return null;

      const ariaLabel =
        btn.ariaLabel ||
        (typeof btn.tooltip === "string" ? btn.tooltip : btn.id);
      const buttonNode = (
        <ActionIcon
          variant={isActive ? "primary" : "quiet"}
          className="workbench-bar-action-icon"
          onClick={triggerAction}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-pressed={isActive ? true : undefined}
          hover={isActive ? true : false}
        >
          {btn.icon}
        </ActionIcon>
      );
      return renderWithTooltip(buttonNode, btn.tooltip);
    },
    [actions, allButtonsDisabled, disableForFullscreen],
  );

  // View options
  const viewOptions: ViewOption[] = [
    {
      value: "viewer",
      label: t("workbenchBar.viewer", "Viewer"),
      icon: <Icon name="file" size={20} />,
    },
    {
      value: "pageEditor",
      label: t("workbenchBar.pageEditor", "Page Editor"),
      icon: <Icon name="rows-3" size={20} />,
    },
    {
      value: "fileEditor",
      label: t("workbenchBar.activeFiles", "Active Files"),
      icon: <Icon name="folder" size={20} />,
    },
    ...customWorkbenchViews
      .filter((v) => v.data != null)
      .map((v) => ({
        value: v.workbenchId,
        label: v.label,
        icon: v.icon ?? <Icon name="file" size={20} />,
      })),
  ];

  // Reflow the top row by content width: when the views + globals leave too
  // little room for a usable search, bump the search to its own row
  const barRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The strip lays its single row out itself; search isn't in the inline bar
    // to measure, so there's nothing to reflow.
    if (strip.enabled) return;
    const bar = barRef.current;
    if (!bar) return;
    const MIN_SEARCH_WIDTH = 320;
    const measure = () => {
      const viewsEl = bar.querySelector<HTMLElement>(".workbench-bar-views");
      const globalsEl = bar.querySelector<HTMLElement>(
        ".workbench-bar-globals",
      );
      const viewsWidth = viewsEl?.offsetWidth ?? 0;
      const globalsWidth = globalsEl?.offsetWidth ?? 0;
      // clientWidth minus the two side clusters, the bar's 16px h-padding and
      // the two 8px column gaps flanking the search.
      const available = bar.clientWidth - viewsWidth - globalsWidth - 16 - 16;
      const wrapped = available < MIN_SEARCH_WIDTH;
      bar.dataset.wrapped = String(wrapped);
      // Centre the search on the bar rather than its slot — clamped to the
      // slot's spare width, because the shift is a transform (no layout) and
      // an unclamped value would paint the pill over the adjacent cluster.
      const slotEl = bar.querySelector<HTMLElement>(".workbench-bar-search");
      const pillEl = slotEl?.querySelector<HTMLElement>(".super-search");
      const slack = Math.max(
        0,
        ((slotEl?.offsetWidth ?? 0) - (pillEl?.offsetWidth ?? 0)) / 2,
      );
      const centred = (globalsWidth - viewsWidth) / 2;
      const offset = Math.min(slack, Math.max(-slack, centred));
      bar.style.setProperty(
        "--workbench-bar-search-offset",
        wrapped ? "0px" : `${offset}px`,
      );
    };
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    const viewsEl = bar.querySelector<HTMLElement>(".workbench-bar-views");
    const globalsEl = bar.querySelector<HTMLElement>(".workbench-bar-globals");
    if (viewsEl) ro.observe(viewsEl);
    if (globalsEl) ro.observe(globalsEl);
    measure();
    return () => ro.disconnect();
  }, [strip.enabled]);

  // Left: optional "Back to File library" + view switcher.
  const viewsCluster = (
    <div className="workbench-bar-views" data-tour="view-switcher">
      {returnRoute && hasFiles && (
        <>
          <Button
            variant="tertiary"
            className="workbench-bar-view-btn workbench-bar-back-btn"
            onClick={handleBackToFiles}
            aria-label={t(
              returnRoute.label
                ? "filesPage.backToFolder"
                : "filesPage.backToMyFiles",
              returnRoute.label
                ? `Back to ${returnRoute.label}`
                : "Back to File library",
              { folder: returnRoute.label ?? "" },
            )}
            leftSection={<Icon name="arrow-left" size={"1.1rem"} />}
          >
            <span className="workbench-bar-view-label">
              {returnRoute.label
                ? t("filesPage.backToFolder", "Back to {{folder}}", {
                    folder: returnRoute.label,
                  })
                : t("filesPage.backToMyFiles", "Back to File library")}
            </span>
          </Button>
          <div className="workbench-bar-divider" />
        </>
      )}
      {/* Not in the library: it browses files rather than showing one, and the
          rail is what moves between surfaces. */}
      {currentView !== "myFiles" && (hasFiles || isCustomView) && (
        <SegmentedControl<WorkbenchType>
          className="workbench-bar-views"
          size="sm"
          value={currentView}
          onChange={setCurrentView}
          variant="secondary"
          options={viewOptions.map((opt) => ({
            value: opt.value,
            label: (
              <>
                {opt.icon}
                <span
                  className={`workbench-bar-view-label${
                    opt.value === openView ? " is-open" : ""
                  }`}
                >
                  <span ref={measureViewLabel}>{opt.label}</span>
                </span>
              </>
            ),
          }))}
        />
      )}
      {barLeadButtons.map((btn) => {
        const content = renderButton(btn);
        if (!content) return null;
        return (
          <div className="workbench-bar-lead" key={btn.id}>
            <div className="workbench-bar-divider" />
            {content}
          </div>
        );
      })}
    </div>
  );

  // Global super search - always present, even on the homepage.
  const searchCluster = (
    <div className="workbench-bar-search">
      <SuperSearch scopes={searchScopes} />
    </div>
  );

  const renderRowButton = (btn: WorkbenchBarButtonConfig) => {
    const content = renderButton(btn);
    if (!content) return null;
    return (
      <div key={btn.id} className="workbench-bar-action-wrapper">
        {content}
      </div>
    );
  };

  // The edge groups and the centred lanes. A desktop row holds them in one
  // element its layout can rearrange; a phone's row scrolls them as one strip.
  const lanes = (
    <>
      {!isMobile && (
        <div className="workbench-bar-row-start">
          {rowStartButtons.map(renderRowButton)}
        </div>
      )}
      <div className="workbench-bar-center-scroll">
        {/* A phone's row scrolls, so its edge controls scroll with it. */}
        {isMobile && rowStartButtons.map(renderRowButton)}
        {sectionsWithButtons.map(
          ({ section, buttons: sectionButtons }, idx) => (
            <React.Fragment key={section}>
              {idx > 0 && <div className="workbench-bar-divider" />}
              {sectionButtons.map(renderRowButton)}
            </React.Fragment>
          ),
        )}
        {isMobile && rowEndButtons.map(renderRowButton)}
      </div>
      {!isMobile && (
        <div className="workbench-bar-row-end">
          {rowEndButtons.map(renderRowButton)}
        </div>
      )}
    </>
  );

  // Tool buttons - second row, only rendered when buttons exist.
  const toolRow =
    sectionsWithButtons.length > 0 ||
    rowStartButtons.length > 0 ||
    rowEndButtons.length > 0 ? (
      <div
        className={`workbench-bar-center${
          isMobile && mobileToolsExpanded
            ? " workbench-bar-center--expanded"
            : ""
        }`}
      >
        {isMobile ? lanes : <div className="workbench-bar-lanes">{lanes}</div>}
        <WorkbenchBarToolbarHandle
          isMobile={isMobile}
          expanded={mobileToolsExpanded}
          onToggleExpanded={toggleMobileTools}
        />
      </div>
    ) : null;

  // Right: global buttons - export group left, close anchored right.
  const globalsCluster = (
    <div className="workbench-bar-globals">
      {/* A view's own controls, ahead of the globals every view shares. */}
      {barRowButtons.map((btn) => {
        const content = renderButton(btn);
        if (!content) return null;
        return (
          <div key={btn.id} className="workbench-bar-action-wrapper">
            {content}
          </div>
        );
      })}
      {barRowButtons.length > 0 && (
        <div className="workbench-bar-divider workbench-bar-globals-sep" />
      )}
      {/* Share (viewer only; opens the same modal as My Files "Manage sharing") */}
      {currentView === "viewer" && sharingEnabled && (
        <ViewerShareButton disabled={actionsDisabled} />
      )}

      {isMobile ? (
        <WorkbenchBarMobileActions {...globalActionProps} />
      ) : (
        <WorkbenchBarDesktopActions
          {...globalActionProps}
          enforcingProgress={enforcingProgress}
        />
      )}
      {isPhone && (
        <>
          {/* Last in the globals, so it is the rightmost control. */}
          <div className="workbench-bar-divider workbench-bar-globals-sep" />
          <NotificationBell />
        </>
      )}
    </div>
  );

  // With a title-bar strip, the top row lives in it: portal the view switcher and
  // globals into its slots, keep the tool row inline, and leave search to the
  // strip (which owns the single SuperSearch instance).
  if (strip.enabled) {
    return (
      <>
        {strip.viewsSlot && createPortal(viewsCluster, strip.viewsSlot)}
        {strip.globalsSlot && createPortal(globalsCluster, strip.globalsSlot)}
        {toolRow && (
          <div
            ref={barRef}
            className="workbench-bar"
            data-wrapped="false"
            data-portaled="true"
          >
            {toolRow}
          </div>
        )}
      </>
    );
  }

  return (
    <div
      ref={barRef}
      className="workbench-bar"
      data-wrapped="false"
      data-tour="workbench-bar"
    >
      {viewsCluster}
      {searchCluster}
      {toolRow}
      {globalsCluster}
    </div>
  );
}
