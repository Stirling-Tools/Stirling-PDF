import { createElement } from "react";
import { parseInline, parseMarkdown, type MdNode } from "../../lib/markdown";

function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((p, i) => {
        if (p.kind === "bold") return <strong key={i}>{p.text}</strong>;
        if (p.kind === "em") return <em key={i}>{p.text}</em>;
        if (p.kind === "code") return <code key={i}>{p.text}</code>;
        return <span key={i}>{p.text}</span>;
      })}
    </>
  );
}

function MdTable({ rows }: { rows: string[][] }) {
  const [head, ...body] = rows;
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>{head?.map((c, i) => <th key={i}><Inline text={c} /></th>)}</tr>
        </thead>
        <tbody>
          {body.map((r, i) => (
            <tr key={i}>{r.map((c, k) => <td key={k}><Inline text={c} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Node({ node }: { node: MdNode }) {
  switch (node.kind) {
    case "heading":
      return createElement(`h${Math.min(6, node.level)}`, null, <Inline text={node.text} />);
    case "list":
      return <ul>{node.items.map((t, i) => <li key={i}><Inline text={t} /></li>)}</ul>;
    case "table":
      return <MdTable rows={node.rows} />;
    case "code":
      return <pre>{node.text}</pre>;
    case "page":
      return <div className="md-page">Page {node.page}</div>;
    default:
      return <p><Inline text={node.text} /></p>;
  }
}

export function MarkdownView({ markdown }: { markdown: string }) {
  return (
    <div className="markdown">
      {parseMarkdown(markdown).map((n, i) => (
        <Node key={i} node={n} />
      ))}
    </div>
  );
}
