import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { assertLiftable } from "@editor/tools/pdfTextEditor/commands/liftFromForm";
import { MoveShapeCommand } from "@editor/tools/pdfTextEditor/commands/MoveShapeCommand";
import { MoveTextRunCommand } from "@editor/tools/pdfTextEditor/commands/MoveTextRunCommand";
import {
  idsPushedBelow,
  isLevel,
  type Graphic,
  type Obstacle,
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
  move(): Command[];
}

/**
 * The moves that make room for a table whose bottom edge has come down from
 * `oldBottom`: the text, images and drawings it now covers, what those land
 * on and what carries on their lines past the table's width, all by the height
 * it gained. Drawings whose parts touch move as one. Empty when nothing is
 * covered, and also when something in the way cannot move or would leave the
 * page (see runsPushedBelow).
 */
export function movesBelowTable(
  doc: EditorDocument,
  page: Page,
  model: TableModel,
  oldBottom: number,
): Command[] {
  const { bounds, cells } = model.snapshot();
  const drop = oldBottom - bounds.y;
  const shift = { pageIndex: page.index, dx: 0, dy: -drop };
  const ownRuns = new Set(cells.flatMap((cell) => cell.runIds));
  const graphics: MovableGraphic[] = [
    ...imagesOn(page, drop),
    ...drawingsOn(page, model, oldBottom).map(({ shapeIds, ...drawing }) => ({
      ...drawing,
      move: () =>
        shapeIds.map((shapeId) => new MoveShapeCommand({ ...shift, shapeId })),
    })),
    ...page.tables
      .filter((other) => other !== model)
      .map((other) => ({
        id: other.id,
        bounds: other.snapshot().bounds,
        fixed: true,
        move: () => [],
      })),
  ];
  const others = [
    ...page.runs.filter((run) => !ownRuns.has(run.id)),
    ...graphics,
  ];
  const ids =
    idsPushedBelow(
      page,
      { bounds, fontSize: model.fontSize },
      // Nothing below the table can land on what ends above its bottom, though a large heading's line box may reach that far down.
      others.filter((item) => !(item.bounds.y >= oldBottom)),
      oldBottom,
      drop,
      looseBeyond(bounds, others, oldBottom),
    ) ?? [];
  const runs = ids.flatMap((id) => page.findRun(id) ?? []);
  if (!liftable(doc, page, runs)) return [];
  const moved = new Set(ids);
  return [
    ...runs.map(({ id }) => new MoveTextRunCommand({ ...shift, runId: id })),
    ...graphics.filter(({ id }) => moved.has(id)).flatMap((g) => g.move()),
  ];
}

// What is level with something under `table` but past its sides, such as the end of a line drawn in pieces. A column of its own stays: what hangs under something beside the table, and all below that.
function looseBeyond(
  table: PageRect,
  others: readonly Obstacle[],
  oldBottom: number,
): Set<string> {
  const loose = new Set<string>();
  const sharesWidth = (a: PageRect, b: PageRect) =>
    a.x < b.x + b.width && b.x < a.x + a.width;
  const isBelow = ({ bounds }: Obstacle) =>
    topOf(bounds) <= oldBottom + EDGE_SLACK_PT;
  const isUnder = ({ bounds }: Obstacle) => sharesWidth(bounds, table);
  const below = others.filter(isBelow);
  const under = below.filter(isUnder);
  const beyond = below
    .filter((item) => !isUnder(item))
    .sort((a, b) => topOf(b.bounds) - topOf(a.bounds));
  const held = others
    .filter((item) => !isBelow(item) && item.bounds.y < topOf(table))
    .map(({ bounds }) => bounds);
  for (const item of beyond) {
    const hangs = held.some(
      (above) => above.y >= item.bounds.y && sharesWidth(above, item.bounds),
    );
    if (!hangs && under.some((other) => isLevel(item, other)))
      loose.add(item.id);
    else held.push(item.bounds);
  }
  return loose;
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

function imagesOn(page: Page, drop: number): MovableGraphic[] {
  return page.images.map((image) => ({
    id: image.id,
    bounds: visibleImageBounds(image),
    fixed: image.locked || image.containerPtr !== 0,
    move: () => [
      new SetImageTransformCommand({
        pageIndex: page.index,
        imageId: image.id,
        nextBounds: { ...image.bounds, y: image.bounds.y - drop },
      }),
    ],
  }));
}

function drawingsOn(
  page: Page,
  model: TableModel,
  oldBottom: number,
): Array<Graphic & { shapeIds: string[] }> {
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
  const drop = oldBottom - bounds.y;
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
  const drawing = (
    id: string,
    parts: readonly ShapeObjectSnapshot[],
    fixed = parts.some((part) => !part.movable),
  ) => ({
    id,
    shapeIds: parts.map((part) => part.id),
    bounds: atLeast(
      parts.map((part) => part.bounds).reduce(unionRect),
      MIN_EXTENT_PT,
    ),
    fixed,
  });
  const reachesUp = (part: ShapeObjectSnapshot) =>
    topOf(part.bounds) > oldBottom + EDGE_SLACK_PT;
  return grouped(shapes.filter((shape) => !ofTable.has(shape))).flatMap(
    (parts) => {
      const beside = parts.filter(reachesUp);
      if (beside.length === 0) return [drawing(parts[0].id, parts)];
      // What reaches up beside the table stays, like the sides of a frame round the page. The rest is in the way line by line, and moves only as far as it stays joined to that.
      return grouped(parts.filter((part) => !reachesUp(part))).flatMap(
        (lower) => {
          const stuck = lower.some((part) => {
            const moved = { ...part.bounds, y: part.bounds.y - drop };
            return (
              !part.movable ||
              moved.y < page.display.cropBottom ||
              beside.some(
                ({ bounds: kept }) =>
                  meets(part.bounds, kept) && !meets(moved, kept),
              )
            );
          });
          return lower.map((part) => drawing(lower[0].id, [part], stuck));
        },
      );
    },
  );
}

const topOf = ({ y, height }: PageRect) => y + height;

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
