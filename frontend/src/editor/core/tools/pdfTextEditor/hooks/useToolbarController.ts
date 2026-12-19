import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { useSelectionActions } from "@editor/tools/pdfTextEditor/hooks/useSelectionActions";
import { useAccessibilityReview } from "@editor/tools/pdfTextEditor/hooks/useAccessibilityReview";
import { useAnnotationAccessibility } from "@editor/tools/pdfTextEditor/hooks/useAnnotationAccessibility";
import { useImageAccessibility } from "@editor/tools/pdfTextEditor/hooks/useImageAccessibility";
import { useGraphicAccessibility } from "@editor/tools/pdfTextEditor/hooks/useGraphicAccessibility";
import { useCaptionLink } from "@editor/tools/pdfTextEditor/hooks/useCaptionLink";
import { useContentsAccessibility } from "@editor/tools/pdfTextEditor/hooks/useContentsAccessibility";
import { useListAccessibility } from "@editor/tools/pdfTextEditor/hooks/useListAccessibility";
import { useTextAccessibility } from "@editor/tools/pdfTextEditor/hooks/useTextAccessibility";
import { useTableAccessibility } from "@editor/tools/pdfTextEditor/hooks/useTableAccessibility";
import {
  isScanRun,
  scanDrawnFont,
  type ScanDrawnFont,
} from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import {
  scanFacesGeneration,
  subscribeScanFaces,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";
import { deriveToolbarState } from "@editor/tools/pdfTextEditor/util/toolbarState";
import {
  rangeFontIds,
  selectedPartOfRun,
} from "@editor/tools/pdfTextEditor/commands/StyleTextRangeCommand";
import { useDocumentFontCompletion } from "@editor/tools/pdfTextEditor/hooks/useDocumentFontCompletion";
import {
  loadedExternalFonts,
  subscribeExternalFonts,
} from "@editor/tools/pdfTextEditor/util/externalFonts";
import { loadServerFonts } from "@editor/tools/pdfTextEditor/util/serverFonts";
import {
  ChangeZOrderCommand,
  type ZOrderMode,
} from "@editor/tools/pdfTextEditor/commands/ChangeZOrderCommand";
import { KeepWidthCommand } from "@editor/tools/pdfTextEditor/commands/KeepWidthCommand";
import { lineSpacingFactor } from "@editor/tools/pdfTextEditor/commands/SetLineSpacingCommand";
import { EditTextCommand } from "@editor/tools/pdfTextEditor/commands/EditTextCommand";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { MoveTextRunCommand } from "@editor/tools/pdfTextEditor/commands/MoveTextRunCommand";
import { SetImageTransformCommand } from "@editor/tools/pdfTextEditor/commands/SetImageTransformCommand";
import { SetLockCommand } from "@editor/tools/pdfTextEditor/commands/SetLockCommand";
import {
  TransformImageObjectCommand,
  type ImageTransformMode,
} from "@editor/tools/pdfTextEditor/commands/TransformImageObjectCommand";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { EditorViewState } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type {
  SelectionState,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import {
  isExternalImageEditSupported,
  startExternalImageEdit,
  type ExternalEditWatch,
} from "@editor/tools/pdfTextEditor/util/externalImageEdit";
import {
  decodeBytesForEmbed,
  decodeImageForEmbed,
  pickImageFile,
} from "@editor/tools/pdfTextEditor/util/imagePicking";
import { readImageObjectPixels } from "@editor/tools/pdfTextEditor/util/imagePixels";
import { flowingSelection } from "@editor/tools/pdfTextEditor/util/pageFlow";
import type { FontPickFailure } from "@editor/tools/pdfTextEditor/hooks/useSelectionActions";
import {
  formatsUpright,
  SetParagraphFormatCommand,
  TEXT_STYLES,
  type TextStyleName,
} from "@editor/tools/pdfTextEditor/commands/paragraphFormat";

type AlignMode = "left" | "center-h" | "right" | "top" | "middle-v" | "bottom";

// Everything the contextual `Toolbar` needs, derived from the shared
// `EditorStore`.
const CAN_UNDO = 1;
const CAN_REDO = 2;

// Read from the store, not the deferred state the bars render: a stale enabled redo gets clicked past the end of history.
export function useHistoryFlags(store: EditorStore): {
  canUndo: boolean;
  canRedo: boolean;
} {
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribe(onChange),
    [store],
  );
  const read = useCallback(
    () => (store.canUndo ? CAN_UNDO : 0) | (store.canRedo ? CAN_REDO : 0),
    [store],
  );
  const flags = useSyncExternalStore(subscribe, read, read);
  return {
    canUndo: (flags & CAN_UNDO) !== 0,
    canRedo: (flags & CAN_REDO) !== 0,
  };
}

function flowingStep(
  store: EditorStore,
  change: () => Promise<unknown>,
): Promise<void> {
  return store.batch(() => flowingSelection(store, change));
}

export function useToolbarController(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
) {
  const sel = useSelectionActions(store);
  const history = useHistoryFlags(store);
  const imageA11y = useImageAccessibility(store, state, selection);
  const graphicA11y = useGraphicAccessibility(store, state, selection);
  const annotationA11y = useAnnotationAccessibility(store, state, selection);
  const a11yReview = useAccessibilityReview(store, state);
  const textA11y = useTextAccessibility(store, state, selection);
  const contentsA11y = useContentsAccessibility(store, state, selection);
  const listA11y = useListAccessibility(store, state, selection);
  const captionLink = useCaptionLink(store, state, selection);
  const tableA11y = useTableAccessibility(store, state, selection);

  const onToggleLock = useCallback(() => {
    const doc = store.document;
    if (!doc) return;
    const selRuns = new Set(store.selection.value.runIds);
    const selImages = new Set(store.selection.value.imageIds);
    if (selRuns.size === 0 && selImages.size === 0) return;
    let allLocked = true;
    for (const p of doc.loadedPages()) {
      for (const r of p.runs)
        if (selRuns.has(r.id) && !r.locked) allLocked = false;
      for (const im of p.images)
        if (selImages.has(im.id) && !im.locked) allLocked = false;
    }
    const nextLocked = !allLocked;
    for (const p of doc.loadedPages()) {
      for (const r of p.runs)
        if (selRuns.has(r.id) && r.locked !== nextLocked) {
          store.dispatch(
            new SetLockCommand({
              pageIndex: p.index,
              runId: r.id,
              locked: nextLocked,
            }),
          );
        }
      for (const im of p.images)
        if (selImages.has(im.id) && im.locked !== nextLocked) {
          store.dispatch(
            new SetLockCommand({
              pageIndex: p.index,
              imageId: im.id,
              locked: nextLocked,
            }),
          );
        }
    }
  }, [store]);

  const onChangeZOrder = useCallback(
    (mode: ZOrderMode) => {
      const doc = store.document;
      if (!doc) return;
      const selRuns = new Set(store.selection.value.runIds);
      const selImages = new Set(store.selection.value.imageIds);
      if (selRuns.size === 0 && selImages.size === 0) return;
      for (const p of doc.loadedPages()) {
        for (const r of p.runs) {
          if (!selRuns.has(r.id)) continue;
          store.dispatch(
            new ChangeZOrderCommand({ pageIndex: p.index, runId: r.id, mode }),
          );
        }
        for (const im of p.images) {
          if (!selImages.has(im.id)) continue;
          store.dispatch(
            new ChangeZOrderCommand({
              pageIndex: p.index,
              imageId: im.id,
              mode,
            }),
          );
        }
      }
    },
    [store],
  );

  const onAlign = useCallback(
    (mode: AlignMode) => {
      const doc = store.document;
      if (!doc) return;
      const selRuns = new Set(store.selection.value.runIds);
      const selImages = new Set(store.selection.value.imageIds);
      // Single multi-line paragraph + a horizontal mode: align the lines
      // WITHIN that paragraph instead of requiring a 2+ object selection.
      if (
        selRuns.size === 1 &&
        selImages.size === 0 &&
        (mode === "left" || mode === "center-h" || mode === "right")
      ) {
        const runId = [...selRuns][0];
        for (const p of doc.loadedPages()) {
          const run = p.runs.find((r) => r.id === runId);
          if (!run) continue;
          if (
            run.paragraphLineSlots.length >= 2 &&
            formatsUpright(run, p.display.rotate)
          )
            store.dispatch(
              new SetParagraphFormatCommand({
                pageIndex: p.index,
                runIds: [runId],
                align: mode === "center-h" ? "center" : mode,
              }),
            );
          return;
        }
      }
      if (selRuns.size + selImages.size < 2) return;
      // One gesture must be one undo step, not one per object.
      const moves: Array<MoveTextRunCommand | SetImageTransformCommand> = [];
      for (const p of doc.loadedPages()) {
        const items: Array<{
          kind: "run" | "image";
          id: string;
          bounds: { x: number; y: number; width: number; height: number };
        }> = [];
        // Locked objects stay selectable but must never be moved, the
        // same rule every other bulk path applies.
        for (const r of p.runs) {
          if (!selRuns.has(r.id) || r.locked) continue;
          items.push({ kind: "run", id: r.id, bounds: r.bounds });
        }
        for (const im of p.images) {
          if (!selImages.has(im.id) || im.locked) continue;
          items.push({ kind: "image", id: im.id, bounds: im.bounds });
        }
        if (items.length < 2) continue;
        const lefts = items.map((it) => it.bounds.x);
        const rights = items.map((it) => it.bounds.x + it.bounds.width);
        const bottoms = items.map((it) => it.bounds.y);
        const tops = items.map((it) => it.bounds.y + it.bounds.height);
        const minLeft = Math.min(...lefts);
        const maxRight = Math.max(...rights);
        const minBottom = Math.min(...bottoms);
        const maxTop = Math.max(...tops);
        const centreX = (minLeft + maxRight) / 2;
        const centreY = (minBottom + maxTop) / 2;
        for (const it of items) {
          const b = it.bounds;
          let dx = 0;
          let dy = 0;
          switch (mode) {
            case "left":
              dx = minLeft - b.x;
              break;
            case "right":
              dx = maxRight - (b.x + b.width);
              break;
            case "center-h":
              dx = centreX - (b.x + b.width / 2);
              break;
            case "bottom":
              dy = minBottom - b.y;
              break;
            case "top":
              dy = maxTop - (b.y + b.height);
              break;
            case "middle-v":
              dy = centreY - (b.y + b.height / 2);
              break;
          }
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
          if (it.kind === "run") {
            moves.push(
              new MoveTextRunCommand({
                pageIndex: p.index,
                runId: it.id,
                dx,
                dy,
              }),
            );
          } else {
            moves.push(
              new SetImageTransformCommand({
                pageIndex: p.index,
                imageId: it.id,
                nextBounds: {
                  x: b.x + dx,
                  y: b.y + dy,
                  width: b.width,
                  height: b.height,
                },
              }),
            );
          }
        }
      }
      if (moves.length === 1) store.dispatch(moves[0]);
      else if (moves.length > 1) store.dispatch(new CompositeCommand(moves));
    },
    [store],
  );

  const onDistribute = useCallback(
    (axis: "horizontal" | "vertical") => {
      const doc = store.document;
      if (!doc) return;
      const selRuns = new Set(store.selection.value.runIds);
      const selImages = new Set(store.selection.value.imageIds);
      if (selRuns.size + selImages.size < 3) return;
      // One gesture must be one undo step, not one per object.
      const moves: Array<MoveTextRunCommand | SetImageTransformCommand> = [];
      for (const p of doc.loadedPages()) {
        const items: Array<{
          kind: "run" | "image";
          id: string;
          bounds: { x: number; y: number; width: number; height: number };
        }> = [];
        // Locked objects stay selectable but must never be moved, the
        // same rule every other bulk path applies.
        for (const r of p.runs) {
          if (!selRuns.has(r.id) || r.locked) continue;
          items.push({ kind: "run", id: r.id, bounds: r.bounds });
        }
        for (const im of p.images) {
          if (!selImages.has(im.id) || im.locked) continue;
          items.push({ kind: "image", id: im.id, bounds: im.bounds });
        }
        if (items.length < 3) continue;
        items.sort((a, b) =>
          axis === "horizontal"
            ? a.bounds.x - b.bounds.x
            : a.bounds.y - b.bounds.y,
        );
        const first = items[0].bounds;
        const last = items[items.length - 1].bounds;
        const totalSize =
          axis === "horizontal"
            ? last.x + last.width - first.x
            : last.y + last.height - first.y;
        const sumSize = items.reduce(
          (acc, it) =>
            acc + (axis === "horizontal" ? it.bounds.width : it.bounds.height),
          0,
        );
        const gap = (totalSize - sumSize) / (items.length - 1);
        let cursor =
          axis === "horizontal"
            ? first.x + first.width + gap
            : first.y + first.height + gap;
        for (let i = 1; i < items.length - 1; i++) {
          const it = items[i];
          const b = it.bounds;
          let dx = 0;
          let dy = 0;
          if (axis === "horizontal") {
            dx = cursor - b.x;
            cursor += b.width + gap;
          } else {
            dy = cursor - b.y;
            cursor += b.height + gap;
          }
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
          if (it.kind === "run") {
            moves.push(
              new MoveTextRunCommand({
                pageIndex: p.index,
                runId: it.id,
                dx,
                dy,
              }),
            );
          } else {
            moves.push(
              new SetImageTransformCommand({
                pageIndex: p.index,
                imageId: it.id,
                nextBounds: {
                  x: b.x + dx,
                  y: b.y + dy,
                  width: b.width,
                  height: b.height,
                },
              }),
            );
          }
        }
      }
      if (moves.length === 1) store.dispatch(moves[0]);
      else if (moves.length > 1) store.dispatch(new CompositeCommand(moves));
    },
    [store],
  );

  const onTransformImage = useCallback(
    (mode: ImageTransformMode) => {
      const doc = store.document;
      if (!doc) return;
      const selImages = new Set(store.selection.value.imageIds);
      if (selImages.size === 0) return;
      for (const p of doc.loadedPages()) {
        for (const im of p.images) {
          if (!selImages.has(im.id)) continue;
          store.dispatch(
            new TransformImageObjectCommand({
              pageIndex: p.index,
              imageId: im.id,
              mode,
            }),
          );
        }
      }
    },
    [store],
  );

  const onChangeCase = useCallback(
    (mode: "upper" | "lower" | "title" | "sentence") => {
      const doc = store.document;
      if (!doc) return;
      const selIds = new Set(store.selection.value.runIds);
      if (selIds.size === 0) return;
      const transform = (s: string): string => {
        switch (mode) {
          case "upper":
            return s.toUpperCase();
          case "lower":
            return s.toLowerCase();
          case "title":
            // \p{L}/u instead of \b\w: ASCII word chars mis-cased accented
            // and non-Latin letters ("elan" with acute became "eLan").
            return s.replace(
              /(^|[^\p{L}\p{N}'])([\p{L}\p{N}][\p{L}\p{N}']*)/gu,
              (_m, sep: string, w: string) =>
                sep + w[0].toUpperCase() + w.slice(1).toLowerCase(),
            );
          case "sentence":
            return s.replace(/(^\s*\p{L}|[.!?]\s+\p{L})/gu, (m) =>
              m.toUpperCase(),
            );
        }
      };
      // One composite = one undo step for the whole selection, and locked
      // runs are exempt like every other bulk mutation.
      const cmds: KeepWidthCommand[] = [];
      for (const p of doc.loadedPages()) {
        for (const r of p.runs) {
          if (!selIds.has(r.id) || r.locked || r.textReadOnly) continue;
          const next = transform(r.text);
          if (next === r.text) continue;
          cmds.push(
            new KeepWidthCommand(
              new EditTextCommand({
                pageIndex: p.index,
                runId: r.id,
                nextText: next,
              }),
              { pageIndex: p.index, runId: r.id },
            ),
          );
        }
      }
      if (cmds.length === 1) store.dispatch(cmds[0]);
      else if (cmds.length > 1) store.dispatch(new CompositeCommand(cmds));
    },
    [store],
  );

  // Null until device or server fonts load; re-render then, as italic availability derives from it.
  const externalFonts = useSyncExternalStore(
    subscribeExternalFonts,
    loadedExternalFonts,
    loadedExternalFonts,
  );

  const hasTextSelection = selection.runIds.length > 0;
  useEffect(() => {
    if (hasTextSelection) void loadServerFonts();
  }, [hasTextSelection]);

  useDocumentFontCompletion(store, state, selection, externalFonts);

  // state.pages is unread but changes whenever a restyle redraws the selected characters.
  const selectedFontIds = useMemo(() => {
    const doc = store.document;
    const part = selectedPartOfRun(doc, selection);
    return doc && part
      ? rangeFontIds(doc, part.page, part.run, part.range)
      : null;
  }, [store, selection, state.pages]);

  const toolbarState = useMemo(
    () =>
      deriveToolbarState(
        state.pages,
        selection,
        externalFonts,
        selectedFontIds,
      ),
    [state.pages, selection, externalFonts, selectedFontIds],
  );

  const scanFacesVersion = useSyncExternalStore(
    subscribeScanFaces,
    scanFacesGeneration,
    scanFacesGeneration,
  );
  // Undefined unless the selection is wholly scanned text; null when no single font is in force.
  const scanFont = useMemo<ScanDrawnFont | null | undefined>(() => {
    const doc = store.document;
    if (!doc || selection.runIds.length === 0) return undefined;
    const ids = new Set(selection.runIds);
    const runs = doc
      .loadedPages()
      .flatMap((page) => page.runs.filter((run) => ids.has(run.id)));
    if (runs.length === 0 || !runs.every(isScanRun)) return undefined;
    const fonts = runs.map((run) => scanDrawnFont(doc, run));
    const first = fonts[0];
    return first && fonts.every((font) => font?.family === first.family)
      ? first
      : null;
    // state.pages and scanFacesVersion are unread but change whenever a block is refitted.
  }, [store, selection.runIds, state.pages, scanFacesVersion]);

  const selectionAllLocked = useMemo(() => {
    const runs = new Set(selection.runIds);
    const images = new Set(selection.imageIds);
    if (runs.size === 0 && images.size === 0) return false;
    for (const p of state.pages) {
      for (const r of p.runs) if (runs.has(r.id) && !r.locked) return false;
      for (const im of p.images)
        if (images.has(im.id) && !im.locked) return false;
    }
    return true;
  }, [state.pages, selection]);

  const canAlignLines = useMemo(() => {
    if (selection.runIds.length !== 1 || selection.imageIds.length > 0)
      return false;
    for (const p of state.pages) {
      const run = p.runs.find((r) => r.id === selection.runIds[0]);
      if (run)
        return (
          (run.paragraphSlotCount ?? 0) >= 2 &&
          formatsUpright(run, p.display?.rotate ?? 0)
        );
    }
    return false;
  }, [state.pages, selection]);

  const paragraph = useMemo(() => {
    const ids = new Set(selection.runIds);
    const rotateOf = new Map(
      state.pages.map((p) => [p.pageIndex, p.display?.rotate ?? 0]),
    );
    const runs = state.pages
      .flatMap((p) => p.runs)
      .filter((r) => ids.has(r.id));
    const first = runs[0];
    const canFormat =
      runs.length > 0 &&
      runs.every((r) => formatsUpright(r, rotateOf.get(r.pageIndex) ?? 0));
    const same = <T>(read: (r: TextRunSnapshot) => T) =>
      first && runs.every((r) => read(r) === read(first)) ? read(first) : null;
    const multiLine = runs.some((r) => (r.paragraphSlotCount ?? 0) >= 2);
    const spacing = same((r) =>
      lineSpacingFactor(r.fontSize, r.paragraphLineHeight ?? 0),
    );
    return {
      align: same((r) => r.align ?? null),
      underline: runs.length > 0 && runs.every((r) => r.underline),
      list: same((r) => r.listKind ?? null),
      lineSpacing: multiLine ? spacing : null,
      canSpace: multiLine,
      canFormat,
    };
  }, [state.pages, selection.runIds]);

  const onChangeFontSize = useCallback(
    (size: number) => flowingStep(store, () => sel.changeFontSize(size)),
    [store, sel],
  );
  const onSetLineSpacing = useCallback(
    (factor: number) => flowingStep(store, () => sel.setLineSpacing(factor)),
    [store, sel],
  );

  const onApplyTextStyle = useCallback(
    (name: TextStyleName) => {
      const style = TEXT_STYLES[name];
      const setTag = textA11y.setTag;
      const tagged = !!textA11y.tag;
      let failure: FontPickFailure | null = null;
      return flowingStep(store, async () => {
        const selection = store.selection.value;
        const doc = store.document;
        await sel.changeFontSize(style.size);
        if (store.document !== doc) return;
        store.selection.set(selection);
        failure = await sel.setBold(style.bold);
        if (store.document !== doc) return;
        if (tagged && store.document?.treatAsTagged()) setTag(style.tag);
      }).then(() => failure);
    },
    [store, sel, textA11y.setTag, textA11y.tag],
  );

  const selectionTextReadOnly = useMemo(() => {
    const ids = new Set(selection.runIds);
    const runs = state.pages
      .flatMap((p) => p.runs)
      .filter((r) => ids.has(r.id));
    return runs.length > 0 && runs.every((r) => r.textReadOnly);
  }, [state.pages, selection]);

  const onReplaceImage = useCallback(() => {
    void (async () => {
      const file = await pickImageFile();
      if (!file) return;
      try {
        const picked = await decodeImageForEmbed(file);
        sel.replaceSelectedImage(picked.decoded, picked.jpegBytes);
      } catch (err) {
        store.setError(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [sel, store]);

  const watchRef = useRef<ExternalEditWatch | null>(null);
  useEffect(() => () => watchRef.current?.stop(), []);

  const onEditImageExternally = useCallback(() => {
    void (async () => {
      const doc = store.document;
      const imageId = selection.imageIds[0];
      if (!doc || !imageId) return;
      const target = doc
        .loadedPages()
        .flatMap((page) => page.images)
        .find((img) => img.id === imageId);
      if (!target?.pdfiumObjPtr) return;
      const pixels = readImageObjectPixels(
        doc,
        target.pageIndex,
        target.pdfiumObjPtr,
      );
      if (!pixels) return;
      // Only one image can be watched at a time; starting a second replaces
      // the first rather than leaving two pollers racing over the document.
      watchRef.current?.stop();
      const outcome = await startExternalImageEdit({
        pixels,
        suggestedName: "pdf-image.png",
        onChange: (bytes) => {
          void decodeBytesForEmbed(bytes)
            .then((decoded) =>
              sel.replaceImageById(target.pageIndex, imageId, decoded),
            )
            .catch(() => undefined);
        },
      });
      if (outcome.status === "watching") watchRef.current = outcome.watch;
    })();
  }, [sel, selection.imageIds, store]);

  return {
    state: toolbarState,
    scanFont,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    onUndo: () => store.undo(),
    onRedo: () => store.redo(),
    paragraph,
    onApplyTextStyle,
    onSetAlign: sel.setAlign,
    onToggleUnderline: sel.toggleUnderline,
    onSetLineSpacing,
    onToggleList: sel.toggleList,
    onChangeFontSize,
    onChangeFill: sel.changeFill,
    onChangeOutline: sel.changeOutline,
    onChangeFontFamily: sel.changeFontFamily,
    onToggleBold: sel.toggleBold,
    onToggleItalic: sel.toggleItalic,
    onChangeFontWeight: sel.changeFontWeight,
    onDelete: sel.deleteSelection,
    onDuplicate: sel.duplicateFirstSelected,
    onToggleLock,
    onChangeCase,
    onChangeZOrder,
    onAlign,
    onDistribute,
    onTransformImage,
    onReplaceImage,
    onEditImageExternally,
    externalEditSupported: isExternalImageEditSupported(),
    imageAccessibility: imageA11y.accessibility,
    onSetImageDescription: imageA11y.setDescription,
    onSetImageType: imageA11y.setType,
    onSetImageDecorative: imageA11y.setDecorative,
    graphicAccessibility: graphicA11y.accessibility,
    graphicShapeIds: graphicA11y.shapeIds,
    onSetGraphicDescription: graphicA11y.setDescription,
    onSetGraphicType: graphicA11y.setType,
    onSetGraphicDecorative: graphicA11y.setDecorative,
    annotationAccessibility: annotationA11y.accessibility,
    onTagAnnotation: annotationA11y.tag,
    onSetAnnotationDescription: annotationA11y.setDescription,
    accessibilityReview: a11yReview.review,
    textTag: textA11y.tag,
    onSetTextTag: textA11y.setTag,
    textCanCaption: textA11y.canCaption,
    contents: contentsA11y,
    list: listA11y,
    captionLink,
    textDescription: textA11y.description,
    textLanguage: textA11y.language,
    textInner: textA11y.inner,
    textUntaggedLinks: textA11y.untaggedLinks,
    textUndescribedLinks: textA11y.undescribedLinks,
    table: tableA11y,
    selectionAllLocked,
    selectionTextReadOnly,
    hasRunSelection: selection.runIds.length > 0,
    selectedRunIds: selection.runIds,
    hasImageSelection: selection.imageIds.length > 0,
    selectionCount:
      selection.runIds.length +
      selection.imageIds.length +
      selection.shapeIds.length,
    canAlignLines,
    disabled:
      sel.fittingScan ||
      !state.hasDocument ||
      (selection.runIds.length === 0 && selection.imageIds.length === 0),
  };
}
