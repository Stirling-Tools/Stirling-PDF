import { useState, useEffect, useCallback, useRef, useId } from "react";
import { Text, Checkbox, Stack, Loader, Tooltip } from "@mantine/core";
import { Icon } from "@editor/ui/Icon";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { useTranslation } from "react-i18next";
import { useViewer } from "@editor/contexts/ViewerContext";
import { SidebarBase } from "@editor/components/viewer/SidebarBase";
import "@editor/components/viewer/LayerSidebar.css";
import {
  readPdfLayers,
  applyOCGVisibilityToPdf,
  collectLeafIds,
} from "@editor/components/viewer/layerUtils";

import type { LayerInfo } from "@editor/components/viewer/layerUtils";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
export type { LayerInfo };

interface LayerSidebarProps {
  visible: boolean;
  /** The current PDF file to read layers from. */
  file?: Blob | null;
  /** Stable key that changes when the document changes (used to avoid re-fetching). */
  documentCacheKey?: string;
  /** Called when the user applies layer visibility changes. Receives the modified PDF blob. */
  onApplyLayers: (modifiedBlob: Blob) => Promise<void>;
  /** Called when layer detection completes, reporting whether the PDF has layers. */
  onLayersDetected?: (hasLayers: boolean) => void;
  readOnly?: boolean;
}

type LoadStatus = "idle" | "loading" | "ready" | "no-layers" | "error";

export function LayerSidebar({
  visible,
  file,
  documentCacheKey,
  onApplyLayers,
  readOnly = false,
  onLayersDetected,
}: LayerSidebarProps) {
  const { t } = useTranslation();
  const { toggleLayerSidebar } = useViewer();
  const [layers, setLayers] = useState<LayerInfo[]>([]);
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const labelIdPrefix = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const loadedKeyRef = useRef<string | null>(null);
  // The effect re-runs while a read is pending (the blob's identity changes
  // during an open); reusing the read keeps it to one pdf.js parse per key.
  const pendingReadRef = useRef<{
    key: string;
    read: Promise<LayerInfo[]>;
  } | null>(null);
  // Track whether visibility was set by user interaction (not initial load)
  const userChangedRef = useRef(false);

  // Load layers when the document changes
  useEffect(() => {
    if (!file || !documentCacheKey) {
      setStatus("idle");
      setLayers([]);
      setVisibility({});
      loadedKeyRef.current = null;
      pendingReadRef.current = null;
      userChangedRef.current = false;
      onLayersDetected?.(false);
      return;
    }

    if (loadedKeyRef.current === documentCacheKey) return;

    setStatus("loading");
    setLoadError(null);
    userChangedRef.current = false;

    let cancelled = false;

    let pending = pendingReadRef.current;
    if (pending?.key !== documentCacheKey) {
      pending = { key: documentCacheKey, read: readPdfLayers(file) };
      pendingReadRef.current = pending;
    }
    const inFlight = pending;
    const clearPending = () => {
      if (pendingReadRef.current === inFlight) pendingReadRef.current = null;
    };

    inFlight.read
      .then((layerList) => {
        clearPending();
        if (cancelled) return;

        if (layerList.length === 0) {
          setStatus("no-layers");
          setLayers([]);
          setVisibility({});
          loadedKeyRef.current = documentCacheKey;
          onLayersDetected?.(false);
          return;
        }

        // Build visibility map from the layer defaults (all leaf IDs)
        const visMap: Record<string, boolean> = {};
        const populateVisibility = (items: LayerInfo[]) => {
          for (const item of items) {
            if (item.children && item.children.length > 0) {
              populateVisibility(item.children);
            } else {
              visMap[item.id] = item.visible;
            }
          }
        };
        populateVisibility(layerList);

        setLayers(layerList);
        setVisibility(visMap);
        setStatus("ready");
        loadedKeyRef.current = documentCacheKey;
        onLayersDetected?.(true);
      })
      .catch((err) => {
        clearPending();
        if (cancelled) return;
        setStatus("error");
        setLoadError(
          err instanceof Error
            ? err.message
            : t("viewer.layers.readFailed", "Failed to read PDF layers"),
        );
        onLayersDetected?.(false);
      });

    return () => {
      cancelled = true;
    };
  }, [file, documentCacheKey, onLayersDetected]);

  // Reset when document changes
  useEffect(() => {
    setExpanded({});
    userChangedRef.current = false;
  }, [documentCacheKey]);

  // Auto-apply: debounce visibility changes from user interaction
  useEffect(() => {
    if (!userChangedRef.current || !file || isApplying || layers.length === 0)
      return;

    const timer = setTimeout(async () => {
      setIsApplying(true);
      try {
        const nameVisibility: Record<string, boolean> = {};
        const collectNames = (items: LayerInfo[]) => {
          for (const item of items) {
            if (item.children && item.children.length > 0) {
              collectNames(item.children);
            } else {
              nameVisibility[item.name] = visibility[item.id] ?? item.visible;
            }
          }
        };
        collectNames(layers);

        const arrayBuffer = await file.arrayBuffer();
        const modifiedBytes = await applyOCGVisibilityToPdf(
          arrayBuffer,
          nameVisibility,
        );
        const blob = new Blob([new Uint8Array(modifiedBytes)], {
          type: "application/pdf",
        });

        await onApplyLayers(blob);
      } catch (err) {
        console.error("[LayerSidebar] Failed to apply layer changes:", err);
      } finally {
        setIsApplying(false);
        userChangedRef.current = false;
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [visibility, file, layers, isApplying, onApplyLayers]);

  const toggleLayerVisibility = useCallback(
    (id: string) => {
      if (readOnly) return;
      userChangedRef.current = true;
      setVisibility((prev) => ({ ...prev, [id]: !prev[id] }));
    },
    [readOnly],
  );

  const showAll = useCallback(() => {
    if (readOnly) return;
    userChangedRef.current = true;
    setVisibility((prev) => {
      const updated: Record<string, boolean> = {};
      for (const id of Object.keys(prev)) {
        updated[id] = true;
      }
      return updated;
    });
  }, [readOnly]);

  const hideAll = useCallback(() => {
    if (readOnly) return;
    userChangedRef.current = true;
    setVisibility((prev) => {
      const updated: Record<string, boolean> = {};
      for (const id of Object.keys(prev)) {
        updated[id] = false;
      }
      return updated;
    });
  }, [readOnly]);

  const toggleExpanded = useCallback((id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  }, []);

  const renderLayer = (layer: LayerInfo & { depth: number }) => {
    const hasChildren = Boolean(layer.children && layer.children.length > 0);
    const isExpanded = expanded[layer.id] !== false; // default expanded
    const isLeaf = !hasChildren;
    const labelId = `${labelIdPrefix}-${layer.id.replace(/[^A-Za-z0-9_-]/g, "-")}`;

    const isVisible = isLeaf
      ? (visibility[layer.id] ?? layer.visible)
      : collectLeafIds(layer.children ?? []).every(
          (id) => visibility[id] ?? true,
        );

    return (
      <div
        key={layer.id}
        className="layer-item-wrapper"
        style={{
          marginLeft: layer.depth > 0 ? `${layer.depth * 0.875}rem` : "0",
        }}
      >
        <div
          className={`layer-item ${!isVisible ? "layer-item--hidden" : ""}`}
          onClick={() => {
            if (hasChildren) {
              toggleExpanded(layer.id);
            } else {
              toggleLayerVisibility(layer.id);
            }
          }}
          // A layer's own control is its checkbox, so only a group row, which
          // has none, is a button: one control may not sit inside another.
          role={hasChildren ? "button" : undefined}
          aria-expanded={hasChildren ? isExpanded : undefined}
          tabIndex={hasChildren ? 0 : undefined}
          aria-expanded={hasChildren ? isExpanded : undefined}
          onKeyDown={
            hasChildren
              ? (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleExpanded(layer.id);
                  }
                }
              : undefined
          }
        >
          {hasChildren ? (
            <span
              className="layer-item__expand-btn"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpanded(layer.id);
              }}
            >
              {isExpanded ? (
                <Icon name="chevron-down" size={12} strokeWidth={2.5} />
              ) : (
                <Icon name="chevron-right" size={12} strokeWidth={2.5} />
              )}
            </span>
          ) : (
            <span className="layer-item__expand-placeholder" />
          )}

          {isLeaf && (
            <Checkbox
              size="xs"
              checked={visibility[layer.id] ?? layer.visible}
              disabled={readOnly}
              onChange={() => toggleLayerVisibility(layer.id)}
              onClick={(e) => e.stopPropagation()}
              aria-labelledby={labelId}
              style={{ flexShrink: 0 }}
            />
          )}

          <Tooltip
            label={<PrivateContent>{layer.name}</PrivateContent>}
            position="left"
            withinPortal
            disabled={layer.name.length < 20}
          >
            <span
              id={labelId}
              className={`layer-item__label ${privateContentClassName}`}
            >
              {layer.name}
            </span>
          </Tooltip>
        </div>

        {hasChildren && isExpanded && (
          <div className="layer-item__children">
            {(layer.children ?? []).map((child) =>
              renderLayer({ ...child, depth: 0 }),
            )}
          </div>
        )}
      </div>
    );
  };

  if (!visible) return null;

  const leafIds = collectLeafIds(layers);
  const allVisible = leafIds.every((id) => visibility[id] !== false);
  const allHidden = leafIds.every((id) => visibility[id] === false);

  const layerHeaderActions = (
    <>
      {isApplying && <Loader size="xs" type="dots" />}
      {status === "ready" && leafIds.length > 0 && (
        <>
          <ActionIcon
            variant="tertiary"
            size="sm"
            onClick={showAll}
            disabled={readOnly || allVisible || isApplying}
            aria-label={t("viewer.layers.showAll", "Show all layers")}
            title={t("viewer.layers.showAll", "Show all layers")}
          >
            <Icon name="eye" size={"1rem"} />
          </ActionIcon>
          <ActionIcon
            variant="tertiary"
            size="sm"
            onClick={hideAll}
            disabled={readOnly || allHidden || isApplying}
            aria-label={t("viewer.layers.hideAll", "Hide all layers")}
            title={t("viewer.layers.hideAll", "Hide all layers")}
          >
            <Icon name="eye-off" size={"1rem"} />
          </ActionIcon>
        </>
      )}
    </>
  );

  return (
    <SidebarBase
      className="layer-sidebar"
      title={t("viewer.layers.title", "Layers")}
      icon={<Icon name="layers" size={20} />}
      visible={visible}
      onClose={toggleLayerSidebar}
      closeLabel={t("viewer.layers.closeSidebar", "Close layers sidebar")}
      headerActions={layerHeaderActions}
    >
      {status === "idle" && (
        <div className="sidebar-base__empty-state">
          <Text size="sm" c="dimmed" ta="center">
            {t("viewer.layers.noDocument", "Open a PDF to view its layers.")}
          </Text>
        </div>
      )}

      {status === "loading" && (
        <Stack
          gap="md"
          align="center"
          c="dimmed"
          py="xl"
          className="sidebar-base__loading"
        >
          <Loader size="md" type="dots" />
          <Text size="sm" ta="center">
            {t("viewer.layers.loading", "Loading layers...")}
          </Text>
        </Stack>
      )}

      {status === "error" && (
        <div className="sidebar-base__error">
          <Text size="sm" c="var(--color-red-dark)" ta="center">
            {loadError ??
              t("viewer.layers.loadFailed", "Failed to load layers.")}
          </Text>
        </div>
      )}

      {status === "no-layers" && (
        <div className="sidebar-base__empty-state">
          <Text size="sm" c="dimmed" ta="center">
            {t("viewer.layers.empty", "This document has no layers.")}
          </Text>
        </div>
      )}

      {status === "ready" && layers.length > 0 && (
        <div className="layer-list">
          {layers.map((layer) => renderLayer({ ...layer, depth: 0 }))}
        </div>
      )}
    </SidebarBase>
  );
}
