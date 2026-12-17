import { useState } from "react";

const PAGE = 100;

function Leaf({ value }: { value: unknown }) {
  if (typeof value === "string") return <span className="json-str">"{value}"</span>;
  if (value === null) return <span className="json-null">null</span>;
  return <span className={`json-${typeof value}`}>{String(value)}</span>;
}

function summary(value: object): string {
  return Array.isArray(value) ? `[${value.length}]` : `{${Object.keys(value).length}}`;
}

// Collapsible node; children render only when open so big documents stay fast.
export function JsonNode({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const [open, setOpen] = useState(depth < 1);
  const [limit, setLimit] = useState(PAGE);
  const label = name !== undefined ? <span className="json-key">{name}: </span> : null;
  if (value === null || typeof value !== "object") {
    return (
      <div className="json-row">
        {label}
        <Leaf value={value} />
      </div>
    );
  }
  const entries = Object.entries(value);
  return (
    <div className="json-row">
      <button type="button" className="json-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? "▾" : "▸"} {label}
        <span className="muted">{summary(value)}</span>
      </button>
      {open && (
        <div className="json-children">
          {entries.slice(0, limit).map(([k, v]) => (
            <JsonNode key={k} name={k} value={v} depth={depth + 1} />
          ))}
          {entries.length > limit && (
            <button type="button" className="link" onClick={() => setLimit((l) => l + PAGE)}>
              show {Math.min(PAGE, entries.length - limit)} more
            </button>
          )}
        </div>
      )}
    </div>
  );
}
