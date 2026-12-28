export interface JsonRow {
  /** Identifies the node across expand and collapse. */
  path: string;
  depth: number;
  /** Property name or array index; null at the root. */
  name: string | null;
  value: unknown;
  childCount: number;
}

type Reviver = (
  key: string,
  value: unknown,
  context?: { source?: string },
) => unknown;

/** A number JavaScript would round, kept as written. */
export class PreciseNumber {
  constructor(readonly source: string) {}
}

/** Browsers that omit the reviver's `source` fall back to the rounded value. */
const keepPrecision: Reviver = (_key, value, context) =>
  typeof value === "number" &&
  context?.source !== undefined &&
  Number.isInteger(value) &&
  !Number.isSafeInteger(value)
    ? new PreciseNumber(context.source)
    : value;

export function parseJson(text: string, isLines: boolean): unknown {
  const parse = (source: string): unknown => JSON.parse(source, keepPrecision);
  return isLines
    ? text
        .split(/\r?\n/)
        .filter((line) => line.trim() !== "")
        .map(parse)
    : parse(text);
}

export function childEntries(value: unknown): [string, unknown][] {
  if (value instanceof PreciseNumber) return [];
  return value !== null && typeof value === "object"
    ? Object.entries(value)
    : [];
}

/** Rows to draw, depth first, descending only into paths `isOpen` accepts. */
export function flattenJson(
  root: unknown,
  isOpen: (path: string, depth: number) => boolean,
): JsonRow[] {
  const rows: JsonRow[] = [];
  const pending: Omit<JsonRow, "childCount">[] = [
    { path: "", depth: 0, name: null, value: root },
  ];
  for (let node = pending.pop(); node; node = pending.pop()) {
    const children = childEntries(node.value);
    rows.push({ ...node, childCount: children.length });
    if (children.length === 0 || !isOpen(node.path, node.depth)) continue;
    for (let i = children.length - 1; i >= 0; i--) {
      const [name, value] = children[i];
      pending.push({
        path: `${node.path}/${name.replace(/~/g, "~0").replace(/\//g, "~1")}`,
        depth: node.depth + 1,
        name,
        value,
      });
    }
  }
  return rows;
}
