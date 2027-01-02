import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { assertLiftable } from "@editor/tools/pdfTextEditor/commands/liftFromForm";
import { MoveShapeCommand } from "@editor/tools/pdfTextEditor/commands/MoveShapeCommand";
import { MoveTextRunCommand } from "@editor/tools/pdfTextEditor/commands/MoveTextRunCommand";
import {
  idsPushedBelow,
  type Graphic,
} from "@editor/tools/pdfTextEditor/commands/pushRunsBelow";
import { SetImageTransformCommand } from "@editor/tools/pdfTextEditor/commands/SetImageTransformCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { TableModel } from "@editor/tools/pdfTextEditor/model/TableModel";
import type { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import { unionRect } from "@editor/tools/pdfTextEditor/model/affine";
import type {
  PageRect,
  ShapeObjectSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import { touching } from "@editor/tools/pdfTextEditor/util/graphicAccessibility";
import { visibleImageBounds } from "@editor/tools/pdfTextEditor/util/imageClip";

// A hairline is thinner than the overlap text is allowed, so at its own size nothing would ever count as landing on it.
const MIN_EXTENT_PT = 2;

// A line along the table's bottom edge reaches past it by half its thickness.
const EDGE_SLACK_PT = 2;

interface MovableGraphic extends Graphic {
  moves(dy: number): Command[];
}

/**
 * The moves that make room for a table whose bottom edge has come down from
 * `oldBottom`: the text, images and drawings it now covers, and what those
 * land on, all by the height it gained. Drawings whose parts touch move as
 * one. Empty when nothing is covered, and also when something in the way
 * cannot move or would leave the page (see runsPushedBelow).
 */
export function movesBelowTable(
  doc: EditorDocument,
  page: Page,
  model: TableModel,
  oldBottom: number,
): Command[] {
  const { bounds, cells } = model.snapshot();
  const drop = oldBottom - bounds.y;
  const ownRuns = new Set(cells.flatMap((cell) => cell.runIds));
  const graphics: MovableGraphic[] = [
    ...imagesOn(page),
    ...drawingsOn(page, model, oldBottom),
    ...page.tables
      .filter((other) => other !== model)
      .map((other) => ({
        id: other.id,
        bounds: other.snapshot().bounds,
        fixed: true,
        moves: () => [],
      })),
  ];
  const ids =
    idsPushedBelow(
      page,
      { bounds, fontSize: model.fontSize },
      [...page.runs.filter((run) => !ownRuns.has(run.id)), ...graphics],
      oldBottom,
      drop,
    ) ?? [];
  const runs = ids.flatMap((id) => page.findRun(id) ?? []);
  if (!liftable(doc, page, runs)) return [];
  const moved = new Set(ids);
  return [
    ...runs.map(
      (run) =>
        new MoveTextRunCommand({
          pageIndex: page.index,
          runId: run.id,
          dx: 0,
          dy: -drop,
        }),
    ),
    ...graphics
      .filter(({ id }) => moved.has(id))
      .flatMap((g) => g.moves(-drop)),
  ];
}

// The table has already grown by now, so text that refuses to move has to be found before any of it does.
function liftable(
  doc: EditorDocument,
  page: Page,
  runs: readonly TextRun[],
): boolean {
  try {
    assertLiftable(doc, page, runs);
    return true;
  } catch {
    return false;
  }
}

function imagesOn(page: Page): MovableGraphic[] {
  return page.images.map((image) => ({
    id: image.id,
    bounds: visibleImageBounds(image),
    fixed: image.locked || image.containerPtr !== 0,
    moves: (dy) => [
      new SetImageTransformCommand({
        pageIndex: page.index,
        imageId: image.id,
        nextBounds: { ...image.bounds, y: image.bounds.y + dy },
      }),
    ],
  }));
}

function drawingsOn(
  page: Page,
  model: TableModel,
  oldBottom: number,
): MovableGraphic[] {
  const largeArea = (page.width * page.height) / 4;
  const grouped = (shapes: readonly ShapeObjectSnapshot[]) =>
    touching(shapes, largeArea, () => null);
  // Row shading follows its row, but keeps its first position in the page's list of shapes.
  const fills = new Set(model.rowFills.map((fill) => fill.ptr));
  const shapes = page.shapes
    .filter((shape) => !fills.has(shape.pdfiumObjPtr))
    .map((shape) => shape.snapshot());
  // Lines and shading that recognition left out of the table stay with it. A box drawn right under the table touches them, so they are set aside before grouping.
  const { bounds } = model.snapshot();
  const table = {
    ...bounds,
    y: oldBottom,
    height: bounds.y + bounds.height - oldBottom,
  };
  const ofTable = new Set(
    grouped(shapes.filter((shape) => endsAt(shape.bounds, oldBottom)))
      .filter((parts) => parts.some((part) => meets(part.bounds, table)))
      .flat(),
  );
  return grouped(shapes.filter((shape) => !ofTable.has(shape))).map(
    (parts) => ({
      id: parts[0].id,
      bounds: atLeast(
        parts.map((part) => part.bounds).reduce(unionRect),
        MIN_EXTENT_PT,
      ),
      fixed: parts.some((part) => !part.movable),
      moves: (dy) =>
        parts.map(
          (part) =>
            new MoveShapeCommand({
              pageIndex: page.index,
              shapeId: part.id,
              dx: 0,
              dy,
            }),
        ),
    }),
  );
}

// True for what reaches down to `bottom` or ends above it, but not for a second line drawn just under the table.
function endsAt(rect: PageRect, bottom: number): boolean {
  return (
    rect.y >= bottom - EDGE_SLACK_PT && rect.y + rect.height >= bottom - 0.01
  );
}

function meets(a: PageRect, b: PageRect): boolean {
  return (
    a.x <= b.x + b.width + EDGE_SLACK_PT &&
    b.x <= a.x + a.width + EDGE_SLACK_PT &&
    a.y <= b.y + b.height + EDGE_SLACK_PT &&
    b.y <= a.y + a.height + EDGE_SLACK_PT
  );
}

function atLeast(rect: PageRect, extent: number): PageRect {
  const width = Math.max(rect.width, extent);
  const height = Math.max(rect.height, extent);
  return {
    x: rect.x - (width - rect.width) / 2,
    y: rect.y - (height - rect.height) / 2,
    width,
    height,
  };
}
