import { useEffect, useState } from "react";
import type React from "react";
import { useTranslation } from "react-i18next";
import { Text, Group, Stack, Box, Tooltip, Menu, Modal } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { ImageUploader } from "@editor/components/annotation/shared/ImageUploader";
import { SuggestedToolsSection } from "@editor/components/tools/shared/SuggestedToolsSection";
import { DrawingControls } from "@editor/components/annotation/shared/DrawingControls";
import { finishPendingPageShape } from "@editor/components/viewer/ViewerPointerProviders";
import { MultiClickShapeHint } from "@editor/components/annotation/shared/MultiClickShapeHint";
import type {
  AnnotationToolId,
  AnnotationAPI,
  SignatureAPI,
} from "@editor/components/viewer/viewerTypes";
import type { ViewerContextType } from "@editor/contexts/ViewerContext";
import type { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";
import {
  AnnotationToolRow,
  type AnnotationTool,
} from "@editor/tools/annotate/AnnotationToolRow";
import type { BuildToolOptionsExtras } from "@editor/tools/annotate/useAnnotationStyleState";
import type { AnnotationStyle } from "@editor/tools/annotate/rememberedAnnotationStyle";
import { useStyleFlyout } from "@editor/tools/annotate/useStyleFlyout";

import { Icon } from "@editor/ui/Icon";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

type BuildToolOptionsFn = (
  toolId: AnnotationToolId,
  extras?: BuildToolOptionsExtras,
) => Record<string, unknown>;

interface AnnotationPanelProps {
  activeTool: AnnotationToolId;
  activateAnnotationTool: (toolId: AnnotationToolId) => void;
  styleState: AnnotationStyle;
  applyStyle: (patch: Partial<AnnotationStyle>) => void;
  buildToolOptions: BuildToolOptionsFn;
  selectedTextDraft: string;
  setSelectedTextDraft: (text: string) => void;
  selectedFontSize: number;
  setSelectedFontSize: (size: number) => void;
  annotationApiRef: React.RefObject<AnnotationAPI | null>;
  signatureApiRef: React.RefObject<SignatureAPI | null>;
  viewerContext: ViewerContextType | null;
  setPlacementMode: (value: boolean) => void;
  setSignatureConfig: (config: SignParameters | null) => void;
  computeStampDisplaySize: (
    natural: { width: number; height: number } | null,
  ) => { width: number; height: number };
  stampImageData?: string;
  setStampImageData: (value: string | undefined) => void;
  stampImageSize: { width: number; height: number } | null;
  setStampImageSize: (value: { width: number; height: number } | null) => void;
  setPlacementPreviewSize: (
    value: { width: number; height: number } | null,
  ) => void;
  undo: () => void;
  redo: () => void;
  historyAvailability: { canUndo: boolean; canRedo: boolean };
  onClearDocumentAnnotations: () => boolean | Promise<boolean>;
  onApplyChanges: () => void | Promise<void>;
  applyDisabled: boolean;
}

// AnnotationPanel component extracted from Annotate.tsx to keep the main file smaller.
export function AnnotationPanel(props: AnnotationPanelProps) {
  const { t } = useTranslation();
  const [isClearDocumentModalOpen, setIsClearDocumentModalOpen] =
    useState(false);
  const [isClearingDocumentAnnotations, setIsClearingDocumentAnnotations] =
    useState(false);
  const [isApplyingChanges, setIsApplyingChanges] = useState(false);
  const flyout = useStyleFlyout();

  const {
    activeTool,
    activateAnnotationTool,
    styleState,
    applyStyle,
    buildToolOptions,
    annotationApiRef,
    viewerContext,
    setPlacementMode,
    setSignatureConfig,
    computeStampDisplaySize,
    stampImageData,
    setStampImageData,
    setStampImageSize,
    setPlacementPreviewSize,
    undo,
    redo,
    historyAvailability,
    onClearDocumentAnnotations,
    onApplyChanges,
    applyDisabled,
  } = props;

  const textMarkupTools: AnnotationTool[] = [
    {
      id: "highlight",
      label: t("annotation.highlight", "Highlight"),
      icon: "highlighter",
    },
    {
      id: "underline",
      label: t("annotation.underline", "Underline"),
      icon: "underline",
    },
    {
      id: "strikeout",
      label: t("annotation.strikeout", "Strikeout"),
      icon: "strikethrough",
    },
    {
      id: "squiggly",
      label: t("annotation.squiggly", "Squiggly"),
      icon: "polyline",
    },
  ];

  const drawingTools: AnnotationTool[] = [
    { id: "ink", label: t("annotation.pen", "Pen"), icon: "pencil" },
    {
      id: "inkHighlighter",
      label: t("annotation.freehandHighlighter", "Freehand Highlighter"),
      icon: "brush",
    },
  ];

  const shapeTools: AnnotationTool[] = [
    {
      id: "square",
      label: t("annotation.square", "Square"),
      icon: "square",
    },
    {
      id: "circle",
      label: t("annotation.circle", "Circle"),
      icon: "circle",
    },
    { id: "line", label: t("annotation.line", "Line"), icon: "slash" },
    {
      id: "lineArrow",
      label: t("annotation.lineArrow", "Arrow"),
      icon: "move-up-right",
    },
    {
      id: "polyline",
      label: t("annotation.polyline", "Polyline"),
      icon: "polyline",
    },
    {
      id: "polygon",
      label: t("annotation.polygon", "Polygon"),
      icon: "triangle",
    },
  ];

  const commentTools: AnnotationTool[] = [
    {
      id: "textComment",
      label: t("annotation.comment", "Comment"),
      icon: "message-square",
    },
    {
      id: "insertText",
      label: t("annotation.insertText", "Insert Text"),
      icon: "message-square-plus",
    },
    {
      id: "replaceText",
      label: t("annotation.replaceText", "Replace Text"),
      icon: "replace-text",
    },
  ];

  const otherTools: AnnotationTool[] = [
    {
      id: "text",
      label: t("annotation.text", "Text box"),
      icon: "type",
    },
    { id: "note", label: t("annotation.note", "Note"), icon: "sticky-note" },
    {
      id: "stamp",
      label: t("annotation.stamp", "Add Image"),
      icon: "image-plus",
    },
  ];

  const annotationsVisible = viewerContext?.isAnnotationsVisible ?? true;

  const isMultiClickShape =
    annotationsVisible &&
    (activeTool === "polyline" || activeTool === "polygon");

  useEffect(() => {
    if (!isMultiClickShape) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true'], [role='dialog']",
        )
      ) {
        return;
      }
      event.preventDefault();
      finishPendingPageShape();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMultiClickShape]);

  const handleConfirmClearDocumentAnnotations = async () => {
    if (isClearingDocumentAnnotations || isApplyingChanges) {
      return;
    }

    setIsClearingDocumentAnnotations(true);
    try {
      const didClear = await onClearDocumentAnnotations();
      if (didClear) {
        setIsClearDocumentModalOpen(false);
      }
    } finally {
      setIsClearingDocumentAnnotations(false);
    }
  };

  const handleApplyChangesClick = async () => {
    if (isApplyingChanges || isClearingDocumentAnnotations || applyDisabled) {
      return;
    }

    setIsApplyingChanges(true);
    try {
      await onApplyChanges();
    } catch {
      // The viewer-level save handler reports the failure to the user.
    } finally {
      setIsApplyingChanges(false);
    }
  };

  const changeStyle = (
    tool: AnnotationToolId,
    patch: Partial<AnnotationStyle>,
  ) => {
    applyStyle(patch);
    if (tool !== activeTool) activateAnnotationTool(tool);
  };

  const renderToolRow = (tools: AnnotationTool[]) => (
    <AnnotationToolRow
      tools={tools}
      activeTool={activeTool}
      disabled={!annotationsVisible}
      flyout={flyout}
      style={styleState}
      onActivate={activateAnnotationTool}
      onStyleChange={changeStyle}
    />
  );

  const stampSettings = (
    <Box mt="sm">
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {t("annotation.stampSettings", "Stamp Settings")}
        </Text>
        <ImageUploader
          onImageChange={async (file) => {
            if (file) {
              try {
                const dataUrl: string = await new Promise((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(reader.result as string);
                  reader.onerror = reject;
                  reader.readAsDataURL(file);
                });

                const naturalSize = await new Promise<{
                  width: number;
                  height: number;
                } | null>((resolve) => {
                  const img = new Image();
                  img.onload = () =>
                    resolve({
                      width: img.naturalWidth || img.width,
                      height: img.naturalHeight || img.height,
                    });
                  img.onerror = () => resolve(null);
                  img.src = dataUrl;
                });

                const displaySize = computeStampDisplaySize(naturalSize);
                setStampImageData(dataUrl);
                setStampImageSize(displaySize);
                setPlacementPreviewSize(displaySize);

                setSignatureConfig({
                  signatureType: "image",
                  signatureData: dataUrl,
                });

                setTimeout(() => {
                  viewerContext?.setAnnotationMode(true);
                  setPlacementMode(true);
                  const stampOptions = buildToolOptions("stamp", {
                    stampImageData: dataUrl,
                    stampImageSize: displaySize,
                  });
                  annotationApiRef?.current?.setAnnotationStyle?.(
                    "stamp",
                    stampOptions,
                  );
                  annotationApiRef?.current?.activateAnnotationTool?.(
                    "stamp",
                    stampOptions,
                  );
                }, 150);
              } catch (err) {
                console.error("Failed to load stamp image", err);
              }
            } else {
              setStampImageData(undefined);
              setStampImageSize(null);
              setPlacementMode(false);
              setSignatureConfig(null);
              setPlacementPreviewSize(null);
            }
          }}
          disabled={false}
        />
        {stampImageData && (
          <Stack gap="xs" className={privateContentClassName}>
            <Text size="xs" c="dimmed">
              {t("annotation.imagePreview", "Preview")}
            </Text>
            <img
              src={stampImageData}
              alt="Stamp preview"
              style={{
                maxWidth: "100%",
                maxHeight: "150px",
                objectFit: "contain",
                border: "1px solid #ccc",
                borderRadius: "4px",
              }}
            />
          </Stack>
        )}
      </Stack>
    </Box>
  );

  return (
    <Stack gap="md">
      <Group gap="xs" wrap="nowrap" align="center">
        <Tooltip
          label={t("annotation.selectAndMove", "Select and edit annotations")}
        >
          <Button
            variant={
              activeTool === "select" && annotationsVisible
                ? "primary"
                : "secondary"
            }
            disabled={!annotationsVisible}
            onClick={() => {
              activateAnnotationTool("select");
            }}
            leftSection={<Icon name="pointer" size={20} />}
          >
            {t("annotation.selectAndMove", "Select and Edit")}
          </Button>
        </Tooltip>

        <DrawingControls
          onUndo={undo}
          onRedo={redo}
          canUndo={historyAvailability.canUndo}
          canRedo={historyAvailability.canRedo}
          showPlaceButton={false}
          additionalControls={
            <Menu position="bottom-end" withArrow>
              <Menu.Target>
                <Tooltip label={t("annotation.moreActions", "More actions")}>
                  <ActionIcon
                    variant="tertiary"
                    size="lg"
                    disabled={isApplyingChanges}
                    aria-label={t("annotation.moreActions", "More actions")}
                  >
                    <Icon name="ellipsis" size={20} />
                  </ActionIcon>
                </Tooltip>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  color="var(--c-danger-text)"
                  disabled={isClearingDocumentAnnotations || isApplyingChanges}
                  leftSection={<Icon name="trash" size={18} />}
                  onClick={() => setIsClearDocumentModalOpen(true)}
                >
                  {t(
                    "annotation.clearDocumentAnnotations",
                    "Clear all annotations",
                  )}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          }
        />
      </Group>

      <Box>
        <Text size="sm" fw={600} mb="xs">
          {t("annotation.textMarkup", "Text Markup")}
        </Text>
        {renderToolRow(textMarkupTools)}
      </Box>

      <Box>
        <Text size="sm" fw={600} mb="xs">
          {t("annotation.drawing", "Drawing")}
        </Text>
        {renderToolRow(drawingTools)}
      </Box>

      <Box>
        <Text size="sm" fw={600} mb="xs">
          {t("annotation.shapes", "Shapes")}
        </Text>
        {renderToolRow(shapeTools)}
        <MultiClickShapeHint
          active={isMultiClickShape}
          annotationApiRef={annotationApiRef}
        />
      </Box>

      <Box>
        <Text size="sm" fw={600} mb="xs">
          {t("annotation.comments", "Comments")}
        </Text>
        {renderToolRow(commentTools)}
      </Box>

      <Box>
        <Text size="sm" fw={600} mb="xs">
          {t("annotation.notesStamps", "Notes & Stamps")}
        </Text>
        {renderToolRow(otherTools)}
        {activeTool === "stamp" && stampSettings}
      </Box>

      <Button
        fullWidth
        size="md"
        disabled={
          applyDisabled || isApplyingChanges || isClearingDocumentAnnotations
        }
        loading={isApplyingChanges}
        onClick={() => void handleApplyChangesClick()}
        style={{ marginTop: "0.75rem" }}
      >
        {t("annotation.saveChanges", "Save Changes")}
      </Button>

      <SuggestedToolsSection />

      <Modal
        opened={isClearDocumentModalOpen}
        onClose={() => {
          if (!isClearingDocumentAnnotations) {
            setIsClearDocumentModalOpen(false);
          }
        }}
        title={t(
          "annotation.clearDocumentAnnotationsTitle",
          "Clear all annotations?",
        )}
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t(
              "annotation.clearDocumentAnnotationsDescription",
              "This removes all annotations currently loaded in the editor. Please save changes to persist this in the PDF.",
            )}
          </Text>
          <Group justify="flex-end">
            <Button
              disabled={isClearingDocumentAnnotations}
              onClick={() => setIsClearDocumentModalOpen(false)}
            >
              {t("common.cancel", "Cancel")}
            </Button>
            <Button
              accent="danger"
              loading={isClearingDocumentAnnotations}
              disabled={isApplyingChanges}
              leftSection={<Icon name="trash" size={18} />}
              onClick={() => void handleConfirmClearDocumentAnnotations()}
            >
              {t("annotation.clearDocumentAnnotationsConfirm", "Clear all")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
