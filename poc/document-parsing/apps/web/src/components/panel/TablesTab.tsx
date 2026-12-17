import { downloadText } from "../../lib/format";
import { tableBlocks, tableModel, tableToCsv } from "../../lib/tables";
import type { Block } from "../../types";
import { Empty } from "../common/Feedback";
import type { TabProps } from "./tabTypes";

function HtmlTable({ block }: { block: Block }) {
  const { grid, covered } = tableModel(block.cells ?? []);
  return (
    <div className="table-scroll">
      <table className="data-table">
        <tbody>
          {grid.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => {
                if (covered.has(`${r}:${c}`)) return null;
                const Tag = cell?.header ? "th" : "td";
                return (
                  <Tag key={c} rowSpan={cell?.rowSpan} colSpan={cell?.colSpan}>
                    {cell?.text ?? ""}
                  </Tag>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TablesTab({ doc, fileBase, onJump }: TabProps) {
  const tables = tableBlocks(doc.blocks);
  if (!tables.length) return <Empty>No tables found by this mode.</Empty>;
  return (
    <div className="tab-body">
      {tables.map((t, i) => (
        <section key={t.id} className="card">
          <div className="card-head">
            <strong>
              Table {i + 1} <span className="muted">page {t.page}</span>
            </strong>
            <span className="muted">{t.cells?.length ?? 0} cells</span>
            <button type="button" className="btn btn-sm" onClick={() => onJump({ page: t.page, box: t.box, blockId: t.id })}>
              Show on page
            </button>
            <button type="button" className="btn btn-sm" disabled={!t.cells?.length} onClick={() => downloadText(`${fileBase}-table-${i + 1}.csv`, tableToCsv(t.cells ?? []), "text/csv")}>
              CSV
            </button>
          </div>
          {t.cells?.length ? <HtmlTable block={t} /> : <p className="muted">No cell grid; text only: {t.text}</p>}
        </section>
      ))}
    </div>
  );
}
