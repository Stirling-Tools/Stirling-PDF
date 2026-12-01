/**
 * Form Editor tool panel: fill values, create new fields, or modify existing ones.
 */
import React, {
  useEffect,
  useCallback,
  useState,
  useRef,
  useMemo,
} from "react";
import {
  Text,
  Checkbox,
  Loader,
  Menu,
  ScrollArea,
  Progress,
  Stack,
} from "@mantine/core";
import { createToolSteps } from "@editor/components/tools/shared/ToolStep";
import { UnsavedChangesDialog } from "@editor/components/shared/UnsavedChangesDialog";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Banner } from "@editor/ui/Banner";
import { useTranslation } from "react-i18next";
import { isAxiosError } from "axios";
import {
  useFormFill,
  useAllFormValues,
} from "@editor/tools/formFill/FormFillContext";
import { useNavigation } from "@editor/contexts/NavigationContext";
import { useFieldShortcuts } from "@editor/tools/formFill/useFieldShortcuts";
import { serverMessage } from "@editor/tools/formFill/useFormCommit";
import { useViewer } from "@editor/contexts/ViewerContext";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { pdfEditingLocked } from "@editor/services/pdfPermissions";
import { useAllFiles, useFileState } from "@editor/contexts/FileContext";
import { Skeleton } from "@mantine/core";
import { isStirlingFile, getFormFillFileId } from "@editor/types/fileContext";
import type { BaseToolProps } from "@editor/types/tool";
import type { FormField } from "@editor/tools/formFill/types";
import { FieldInput } from "@editor/tools/formFill/FieldInput";
import { FIELD_TYPE_ICON } from "@editor/tools/formFill/fieldMeta";
import { Icon } from "@editor/ui/Icon";
import {
  extractFormFieldsCsv,
  extractFormFieldsXlsx,
} from "@editor/tools/formFill/formApi";
import type { FormMode } from "@editor/tools/formFill/types";
import {
  FormFieldCreatePanel,
  HoldToPreviewButton,
} from "@editor/tools/formFill/FormFieldCreatePanel";
import { FormActionFooter } from "@editor/tools/formFill/FormActionFooter";
import { FormFieldModifyPanel } from "@editor/tools/formFill/FormFieldModifyPanel";
import { assertFilesNotBlocked } from "@editor/services/policyFileGuard";
import { dispatchFormApply } from "@editor/tools/formFill/formFillEvents";
import { useFormAutoMode } from "@editor/tools/formFill/useFormAutoMode";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import styles from "@editor/tools/formFill/FormFill.module.css";

interface FillMoreActionsProps {
  busy: boolean;
  onRescan: () => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  onExportXlsx: () => void;
}

function FillMoreActions({
  busy,
  onRescan,
  onExportJson,
  onExportCsv,
  onExportXlsx,
}: FillMoreActionsProps) {
  const { t } = useTranslation();
  const label = t("formFill.moreActions", "More actions");
  const download = <Icon name="download" size={16} />;
  return (
    <Menu position="top-end" withArrow>
      <Menu.Target>
        <ActionIcon
          variant="secondary"
          size="md"
          loading={busy}
          aria-label={label}
        >
          <Icon name="ellipsis" size={20} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item
          leftSection={<Icon name="refresh-cw" size={16} />}
          onClick={onRescan}
        >
          {t("formFill.rescanFields", "Re-scan fields")}
        </Menu.Item>
        <Menu.Divider />
        <Menu.Label>{t("formFill.exportData", "Export form data")}</Menu.Label>
        <Menu.Item leftSection={download} onClick={onExportJson}>
          JSON
        </Menu.Item>
        <Menu.Item leftSection={download} onClick={onExportCsv}>
          CSV
        </Menu.Item>
        <Menu.Item leftSection={download} onClick={onExportXlsx}>
          XLSX
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

async function applyFormChanges(blob: Blob): Promise<void> {
  assertFilesNotBlocked();
  await dispatchFormApply(blob);
}

const FormFill = (_props: BaseToolProps) => {
  const { t } = useTranslation();
  const {
    selectedTool,
    registerUnsavedChangesChecker,
    unregisterUnsavedChangesChecker,
    setHasUnsavedChanges,
    registerNavigationWarningHandlers,
    unregisterNavigationWarningHandlers,
  } = useNavigation();
  const { state: fileState } = useFileState();

  const {
    state: formState,
    fetchFields,
    submitForm,
    setValue,
    setActiveField,
    validateForm,
    mode,
    setMode,
    hasUncommittedChanges,
    commitDesign,
    discardDesign,
    discardValues,
    pendingFields,
    modifiedFields,
    deletedFieldNames,
    saving,
    setSaving,
    setCreationType,
    setSelectedField,
    setPreviewing,
  } = useFormFill();

  const modeOptions: { value: FormMode; label: string }[] = useMemo(
    () => [
      { value: "fill", label: t("formFill.mode.fill", "Fill") },
      { value: "create", label: t("formFill.mode.create", "Create") },
      { value: "modify", label: t("formFill.mode.modify", "Modify") },
    ],
    [t],
  );

  const allValues = useAllFormValues();
  const { validationErrors } = formState;

  const { scrollActions, activeFileId } = useViewer();

  const [flatten, setFlatten] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const flattenChanged = flatten;

  const savingRef = useRef(false);

  const handleExtractJson = useCallback(() => {
    setExtracting(true);
    try {
      const data = JSON.stringify(allValues, null, 2);
      const blob = new Blob([data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `form-data-${new Date().getTime()}.json`;
      a.click();
      // Delay revocation so the browser has time to start the download
      setTimeout(() => URL.revokeObjectURL(url), 250);
    } finally {
      setExtracting(false);
    }
  }, [allValues]);
  const activeFieldRef = useRef<HTMLDivElement>(null);
  useFieldShortcuts();

  const isDirtyRef = useRef(formState.isDirty);
  isDirtyRef.current = formState.isDirty || flatten;

  // Fields drawn or edited but never applied are lost on navigation, so the app's existing
  // leave-warning needs to hear about them the way other tools report theirs.
  const hasUncommittedRef = useRef(false);
  hasUncommittedRef.current = hasUncommittedChanges;
  useEffect(() => {
    const checker = () =>
      hasUncommittedRef.current || isDirtyRef.current || savingRef.current;
    registerUnsavedChangesChecker(checker);
    return () => unregisterUnsavedChangesChecker(checker);
  }, [registerUnsavedChangesChecker, unregisterUnsavedChangesChecker]);

  // requestNavigation gates on this flag rather than on the checker above.
  useEffect(() => {
    setHasUnsavedChanges(
      hasUncommittedChanges || formState.isDirty || flatten || saving,
    );
  }, [
    hasUncommittedChanges,
    formState.isDirty,
    flatten,
    saving,
    setHasUnsavedChanges,
  ]);

  // Subscribing read: getFiles() during render doesn't re-run when the workbench
  // changes, so the panel kept showing the pre-hydration (or pre-version) file.
  const { files: activeFiles } = useAllFiles();
  const selectedFileIds = fileState.ui.selectedFileIds;
  const viewedFile = useMemo(() => {
    if (activeFiles.length === 0) return null;
    const viewed = activeFiles.find(
      (file) => isStirlingFile(file) && file.fileId === activeFileId,
    );
    if (viewed) return viewed;
    if (selectedFileIds.length > 0) {
      const sel = activeFiles.find(
        (f) => isStirlingFile(f) && selectedFileIds.includes(f.fileId),
      );
      if (sel) return sel;
    }
    return activeFiles[0];
  }, [activeFiles, selectedFileIds, activeFileId]);
  const pdfAccess = usePdfAccess(viewedFile);
  const editingLocked = pdfEditingLocked(pdfAccess);
  const currentFile = editingLocked ? null : viewedFile;

  const handleExtractCsv = useCallback(async () => {
    if (!currentFile) return;
    setExtracting(true);
    try {
      const blob = await extractFormFieldsCsv(currentFile, allValues);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `form-data-${new Date().getTime()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 250);
    } catch (err) {
      console.error("[FormFill] CSV extraction failed:", err);
      setSaveError(t("formFill.extractCsvError", "Failed to extract CSV"));
    } finally {
      setExtracting(false);
    }
  }, [currentFile, allValues]);

  const handleExtractXlsx = useCallback(async () => {
    if (!currentFile) return;
    setExtracting(true);
    try {
      const blob = await extractFormFieldsXlsx(currentFile, allValues);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `form-data-${new Date().getTime()}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 250);
    } catch (err) {
      console.error("[FormFill] XLSX extraction failed:", err);
      setSaveError(t("formFill.extractXlsxError", "Failed to extract XLSX"));
    } finally {
      setExtracting(false);
    }
  }, [currentFile, allValues]);

  const isActive = selectedTool === "formFill";
  useFormAutoMode(getFormFillFileId(currentFile), isActive);

  // Arming lives in an app-level provider, so leaving the tool would otherwise keep the page
  // in crosshair mode and stage fields for whatever the user opened next.
  useEffect(() => {
    if (isActive) return;
    setCreationType(null);
    setSelectedField(null);
    setPreviewing(false);
  }, [isActive, setCreationType, setSelectedField, setPreviewing]);

  useEffect(() => {
    if (formState.activeFieldName && activeFieldRef.current) {
      activeFieldRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [formState.activeFieldName]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (
      savingRef.current ||
      formState.loading ||
      !currentFile ||
      !isStirlingFile(currentFile)
    )
      return false;
    if (mode === "fill" && !validateForm()) {
      setSaveError(
        t("formFill.requiredFieldsError", "Please fill in all required fields"),
      );
      return false;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      assertFilesNotBlocked();
      if (mode === "fill") {
        await applyFormChanges(await submitForm(currentFile, flatten));
        setFlatten(false);
      } else {
        await commitDesign(currentFile, applyFormChanges);
      }
      return true;
    } catch (err) {
      const status = isAxiosError(err) ? err.response?.status : undefined;
      setSaveError(
        (await serverMessage(err)) ||
          (status === 413
            ? t(
                "formFill.fileTooLarge",
                "File too large. Try reducing the PDF size first.",
              )
            : undefined) ||
          (err instanceof Error ? err.message : undefined) ||
          t("formFill.applyFailed", "Could not apply the changes"),
      );
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [
    formState.loading,
    currentFile,
    mode,
    validateForm,
    t,
    setSaving,
    submitForm,
    flatten,
    commitDesign,
  ]);

  const discardCurrentDraft = useCallback(() => {
    if (mode === "fill") {
      discardValues();
      setFlatten(false);
    } else {
      discardDesign();
    }
    setSaveError(null);
  }, [mode, discardValues, discardDesign]);

  useEffect(() => {
    if (!isActive) return;
    registerNavigationWarningHandlers({
      onApplyAndContinue: async () => {
        if (!(await handleSave()))
          throw new Error("Form changes could not be saved.");
      },
      onDiscardAndContinue: async () => {
        discardCurrentDraft();
      },
    });
    return () => unregisterNavigationWarningHandlers();
  }, [
    isActive,
    handleSave,
    discardCurrentDraft,
    registerNavigationWarningHandlers,
    unregisterNavigationWarningHandlers,
  ]);

  const [pendingMode, setPendingMode] = useState<FormMode | null>(null);
  const requestMode = useCallback(
    (next: FormMode) => {
      if (next === mode || saving || formState.loading) return;
      const crossesSurface = (mode === "fill") !== (next === "fill");
      if (
        crossesSurface &&
        (formState.isDirty || flatten || hasUncommittedChanges)
      ) {
        setPendingMode(next);
        return;
      }
      setSaveError(null);
      setMode(next);
    },
    [
      mode,
      saving,
      formState.loading,
      formState.isDirty,
      flatten,
      hasUncommittedChanges,
      setMode,
    ],
  );

  const discardAndSwitch = useCallback(() => {
    if (savingRef.current) return;
    discardCurrentDraft();
    if (pendingMode) setMode(pendingMode);
    setPendingMode(null);
  }, [discardCurrentDraft, pendingMode, setMode]);

  const applyAndSwitch = useCallback(async () => {
    const saved = await handleSave();
    if (saved && pendingMode) setMode(pendingMode);
    setPendingMode(null);
  }, [handleSave, pendingMode, setMode]);

  // Keyboard shortcut: Ctrl+S to save
  const flattenChangedRef = useRef(flattenChanged);
  flattenChangedRef.current = flattenChanged;
  useEffect(() => {
    if (!isActive) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        if (
          isDirtyRef.current ||
          flattenChangedRef.current ||
          hasUncommittedRef.current
        )
          void handleSave();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isActive, handleSave]);

  // Data loss prevention: warn on beforeunload if dirty
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (formState.isDirty || flatten || hasUncommittedChanges || saving) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [formState.isDirty, flatten, hasUncommittedChanges, saving]);

  const handleRefresh = useCallback(() => {
    if (currentFile) {
      fetchFields(currentFile, getFormFillFileId(currentFile) ?? undefined);
    }
  }, [currentFile, fetchFields]);

  const handleValueChange = useCallback(
    (fieldName: string, value: string) => {
      setValue(fieldName, value);
    },
    [setValue],
  );

  const handleFieldClick = useCallback(
    (fieldName: string, pageIndex?: number) => {
      setActiveField(fieldName);
      if (pageIndex !== undefined) {
        scrollActions.scrollToPage(pageIndex + 1);
      }
    },
    [setActiveField, scrollActions],
  );

  // Progress tracking
  const fillableFields = useMemo(() => {
    return formState.fields.filter(
      (f) => f.type !== "button" && f.type !== "signature",
    );
  }, [formState.fields]);

  // Memoize fillable fields grouped by page (signatures/buttons excluded)
  const { sortedPages, fieldsByPage } = useMemo(() => {
    const byPage = new Map<number, FormField[]>();
    for (const field of fillableFields) {
      const pageIndex =
        field.widgets && field.widgets.length > 0
          ? field.widgets[0].pageIndex
          : 0;
      if (!byPage.has(pageIndex)) {
        byPage.set(pageIndex, []);
      }
      byPage.get(pageIndex)!.push(field);
    }
    const pages = Array.from(byPage.keys()).sort((a, b) => a - b);
    return { sortedPages: pages, fieldsByPage: byPage };
  }, [fillableFields]);

  const fillableCount = fillableFields.length;

  const filledCount = useMemo(() => {
    return fillableFields.filter((f) => {
      const v = allValues[f.name];
      return v && v !== "Off" && v.trim() !== "";
    }).length;
  }, [fillableFields, allValues]);

  const requiredFields = useMemo(() => {
    return fillableFields.filter((f) => f.required);
  }, [fillableFields]);

  const requiredCount = requiredFields.length;

  const filledRequiredCount = useMemo(() => {
    return requiredFields.filter((f) => {
      const v = allValues[f.name];
      return v && v !== "Off" && v.trim() !== "";
    }).length;
  }, [requiredFields, allValues]);

  if (!isActive) return null;
  if (viewedFile && pdfAccess && editingLocked) {
    return (
      <Stack gap="sm" p="sm">
        {createToolSteps().createFilesStep({ selectedFiles: [] })}
      </Stack>
    );
  }
  if (viewedFile && !currentFile) {
    return (
      <div className={styles.root}>
        <Text size="sm" role="status">
          {t("loading", "Loading...")}
        </Text>
      </div>
    );
  }

  const changeCount =
    pendingFields.length +
    deletedFieldNames.length +
    Object.keys(modifiedFields).filter(
      (name) => !deletedFieldNames.includes(name),
    ).length;

  return (
    <div className={styles.root} inert={saving}>
      <UnsavedChangesDialog
        opened={pendingMode !== null}
        saving={saving}
        onKeepWorking={() => {
          if (!savingRef.current) setPendingMode(null);
        }}
        onDiscard={discardAndSwitch}
        onSave={applyAndSwitch}
      />

      <div className={styles.modeTabs}>
        <SegmentedControl
          value={mode}
          onChange={(val) => requestMode(val)}
          options={modeOptions}
          fullWidth
          ariaLabel={t("formFill.mode.label", "Form editor mode")}
        />
      </div>

      {mode !== "fill" && formState.loading && (
        <Text size="xs">
          {t("formFill.analyzingFields", "Analysing form fields...")}
        </Text>
      )}
      {mode !== "fill" && formState.error && (
        <Banner
          tone="danger"
          icon={<Icon name="triangle-alert" size={16} />}
          description={formState.error}
        />
      )}

      {mode === "create" && <FormFieldCreatePanel />}

      {mode === "modify" && <FormFieldModifyPanel />}

      {mode === "fill" && (
        <>
          {/* Header / controls */}
          <div className={styles.header}>
            {/* Loading state */}
            {formState.loading && (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                  }}
                >
                  <Loader size={14} />
                  <Text size="xs" c="dimmed">
                    {t("formFill.analyzingFields", "Analysing form fields...")}
                  </Text>
                </div>
                <Skeleton height={48} radius="sm" />
                <Skeleton height={48} radius="sm" />
              </>
            )}

            {formState.error && (
              <Banner
                tone="danger"
                icon={<Icon name="triangle-alert" size={16} />}
                description={formState.error}
              />
            )}

            {/* Ready state with fields */}
            {!formState.loading && formState.fields.length > 0 && (
              <>
                {/* Progress bar */}
                <div>
                  <div className={styles.progressRow}>
                    <span className={styles.progressLabel}>
                      {filledCount} / {fillableCount}{" "}
                      {t("formFill.filled", "filled")}
                      {requiredCount > 0 && (
                        <span style={{ marginLeft: "0.5rem", opacity: 0.7 }}>
                          ({filledRequiredCount}/{requiredCount}{" "}
                          {t("formFill.requiredAbbreviation", "req")}.)
                        </span>
                      )}
                    </span>
                    <span className={styles.progressLabel}>
                      {fillableCount > 0
                        ? Math.round((filledCount / fillableCount) * 100)
                        : 0}
                      %
                    </span>
                  </div>
                  <Progress
                    value={
                      fillableCount > 0
                        ? (filledCount / fillableCount) * 100
                        : 0
                    }
                    size={6}
                    radius="xl"
                    color={
                      filledRequiredCount === requiredCount
                        ? "var(--c-success)"
                        : "var(--c-primary)"
                    }
                    mt={4}
                  />
                </div>

                <Checkbox
                  label={t(
                    "formFill.flattenAfterFilling",
                    "Flatten after filling",
                  )}
                  checked={flatten}
                  onChange={(e) => setFlatten(e.currentTarget.checked)}
                />
              </>
            )}

            {/* Empty state */}
            {!formState.loading &&
              formState.fields.length === 0 &&
              !formState.error && (
                <div className={styles.emptyState}>
                  <Icon
                    name="file-text"
                    size="2.5rem"
                    className={styles.emptyStateIcon}
                  />
                  <span className={styles.emptyStateText}>
                    {t(
                      "formFill.noFields",
                      "No fillable form fields found in this PDF.",
                    )}
                  </span>
                </div>
              )}
          </div>

          {/* ---- Scrollable field list ---- */}
          {!formState.loading && formState.fields.length > 0 && (
            <ScrollArea className={styles.fieldList}>
              <div className={styles.fieldListInner}>
                {sortedPages.map((pageIdx, i) => (
                  <React.Fragment key={pageIdx}>
                    <div
                      className={styles.pageDivider}
                      style={i === 0 ? { marginTop: 0 } : undefined}
                    >
                      <Text className={styles.pageDividerLabel}>
                        {t("page", "Page")} {pageIdx + 1}
                      </Text>
                    </div>

                    {fieldsByPage.get(pageIdx)!.map((field) => {
                      const isFieldActive =
                        formState.activeFieldName === field.name;
                      const hasError = !!validationErrors[field.name];
                      const pageIndex =
                        field.widgets && field.widgets.length > 0
                          ? field.widgets[0].pageIndex
                          : undefined;

                      return (
                        <div
                          key={field.name}
                          ref={isFieldActive ? activeFieldRef : undefined}
                          className={`${styles.fieldCard} ${
                            isFieldActive ? styles.fieldCardActive : ""
                          } ${hasError ? styles.fieldCardError : ""} ${privateContentClassName}`}
                          onClick={() =>
                            handleFieldClick(field.name, pageIndex)
                          }
                        >
                          <div className={styles.fieldHeader}>
                            <span className={styles.fieldTypeIcon}>
                              <Icon
                                name={FIELD_TYPE_ICON[field.type]}
                                size={14}
                              />
                            </span>
                            <span className={styles.fieldName}>
                              {field.label || field.name}
                            </span>
                            {field.required && (
                              <span className={styles.fieldRequired}>
                                {t("formFill.requiredAbbreviation", "req")}
                              </span>
                            )}
                          </div>

                          {field.type !== "button" &&
                            field.type !== "signature" && (
                              <div className={styles.fieldInputWrap}>
                                <FieldInput
                                  field={field}
                                  onValueChange={handleValueChange}
                                />
                              </div>
                            )}

                          {hasError && (
                            <div className={styles.fieldError}>
                              {validationErrors[field.name]}
                            </div>
                          )}

                          {field.tooltip && (
                            <div className={styles.fieldHint}>
                              {field.tooltip}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </ScrollArea>
          )}
        </>
      )}

      {mode === "fill" && !formState.loading && formState.fields.length > 0 && (
        <FormActionFooter
          label={t("formFill.save", "Save")}
          onSave={() => void handleSave()}
          saving={saving}
          disabled={!formState.isDirty && !flattenChanged}
          error={saveError}
        >
          <FillMoreActions
            busy={extracting}
            onRescan={handleRefresh}
            onExportJson={handleExtractJson}
            onExportCsv={handleExtractCsv}
            onExportXlsx={handleExtractXlsx}
          />
        </FormActionFooter>
      )}

      {mode !== "fill" && (
        <FormActionFooter
          label={t("formFill.modify.commit", {
            count: changeCount,
            defaultValue: "Save {{count}} changes",
          })}
          onSave={() => void handleSave()}
          saving={saving}
          disabled={!currentFile || changeCount === 0}
          error={saveError}
          testId={`form-${mode}-commit`}
        >
          {mode === "create" && <HoldToPreviewButton />}
        </FormActionFooter>
      )}
    </div>
  );
};

export default FormFill;
