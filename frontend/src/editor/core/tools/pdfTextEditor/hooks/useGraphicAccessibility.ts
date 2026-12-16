import { useCallback, useMemo } from "react";
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { RetagBlockCommand } from "@editor/tools/pdfTextEditor/commands/RetagBlockCommand";
import { SetAltTextCommand } from "@editor/tools/pdfTextEditor/commands/SetAltTextCommand";
import { SetDecorativeCommand } from "@editor/tools/pdfTextEditor/commands/SetDecorativeCommand";
import { TagGraphicCommand } from "@editor/tools/pdfTextEditor/commands/TagGraphicCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { DescribableType } from "@editor/tools/pdfTextEditor/model/PageStructure";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type {
  SelectionState,
  ShapeObjectSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import {
  graphicAccessibility,
  retaggableGraphic,
  sharedOwner,
  type GraphicAccessibility,
} from "@editor/tools/pdfTextEditor/util/graphicAccessibility";

/**
 * The accessibility of the selected shapes read as one graphic: null unless
 * one or more shapes and nothing else are selected.
 */
export function useGraphicAccessibility(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
) {
  const shapes = useMemo((): ShapeObjectSnapshot[] => {
    if (
      selection.shapeIds.length === 0 ||
      selection.runIds.length > 0 ||
      selection.imageIds.length > 0
    )
      return [];
    const chosen = new Set(selection.shapeIds);
    return state.pages
      .flatMap((page) => page.shapes)
      .filter((shape) => chosen.has(shape.id));
  }, [state.pages, selection]);

  const accessibility = useMemo((): GraphicAccessibility | null => {
    const doc = store.document;
    return doc ? graphicAccessibility(doc, shapes) : null;
  }, [store, shapes]);

  const setDescription = useCallback(
    (text: string) => {
      const doc = store.document;
      if (!doc || accessibility?.kind !== "describable") return;
      // An emptied field removes the description rather than saving an empty one.
      const command = describeCommand(doc, shapes, text === "" ? null : text);
      if (command) store.dispatch(command);
    },
    [store, shapes, accessibility],
  );

  const setType = useCallback(
    (type: DescribableType) => {
      const doc = store.document;
      if (!doc || accessibility?.kind !== "describable") return;
      if (type === accessibility.type) return;
      store.dispatch(typeCommand(doc, shapes, type));
    },
    [store, shapes, accessibility],
  );

  const setDecorative = useCallback(
    (decorative: boolean) => {
      const doc = store.document;
      if (!doc) return;
      const command = decorativeCommand(doc, shapes, decorative);
      if (command) store.dispatch(command);
    },
    [store, shapes],
  );

  const shapeIds = useMemo(
    () => (accessibility ? shapes.map((s) => s.id) : []),
    [accessibility, shapes],
  );

  return {
    accessibility,
    shapeIds,
    setDescription,
    setType,
    setDecorative,
  };
}

function tagCommand(
  shapes: readonly ShapeObjectSnapshot[],
  as: DescribableType | "artifact",
  alt: string | null = null,
): TagGraphicCommand {
  return new TagGraphicCommand({
    pageIndex: shapes[0].pageIndex,
    shapeIds: shapes.map((s) => s.id),
    as,
    alt,
  });
}

function describeCommand(
  doc: EditorDocument,
  shapes: readonly ShapeObjectSnapshot[],
  alt: string | null,
): Command | null {
  const mcid = sharedOwner(doc, shapes);
  if (mcid !== null) {
    return new SetAltTextCommand({ pageIndex: shapes[0].pageIndex, mcid, alt });
  }
  // Clearing the field of shapes no one element holds leaves them as they are.
  if (alt === null) return null;
  return tagCommand(shapes, "Figure", alt);
}

/** Shapes one element holds are retagged with it; any others become one new element. */
function typeCommand(
  doc: EditorDocument,
  shapes: readonly ShapeObjectSnapshot[],
  type: DescribableType,
): Command {
  const mcid = sharedOwner(doc, shapes);
  if (mcid !== null) {
    return new RetagBlockCommand({
      pageIndex: shapes[0].pageIndex,
      mcid,
      type,
    });
  }
  return tagCommand(shapes, type);
}

/**
 * Shapes the editor can retag are retagged; a figure of the file's changes
 * through its element.
 */
function decorativeCommand(
  doc: EditorDocument,
  shapes: readonly ShapeObjectSnapshot[],
  decorative: boolean,
): Command | null {
  if (retaggableGraphic(doc, shapes)) {
    return tagCommand(shapes, decorative ? "artifact" : "Figure");
  }
  const mcid = sharedOwner(doc, shapes);
  if (mcid === null) return null;
  return new SetDecorativeCommand({
    pageIndex: shapes[0].pageIndex,
    mcid,
    decorative,
  });
}
