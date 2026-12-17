import { formatValue, normalizeFacts, type FormFieldFact } from "../../lib/facts";
import { formatConfidence } from "../../lib/format";
import type { ExtractedField } from "../../types";
import { Empty } from "../common/Feedback";
import { jumpToBlock, type TabProps } from "./tabTypes";

function ExtractedRow({ name, field, doc, onJump }: { name: string; field: ExtractedField } & Pick<TabProps, "doc" | "onJump">) {
  const cite = field.citations?.find((c) => c.block);
  const jump = () => (cite?.block && jumpToBlock(doc, cite.block, onJump)) || (cite?.page && onJump({ page: cite.page }));
  return (
    <tr>
      <th>{name}</th>
      <td>{formatValue(field.value)}</td>
      <td className="muted">{formatConfidence(field.confidence)}</td>
      <td>
        {cite && (
          <button type="button" className="btn btn-sm" onClick={jump}>
            Evidence
          </button>
        )}
      </td>
    </tr>
  );
}

function FormRow({ field, onJump }: { field: FormFieldFact; onJump: TabProps["onJump"] }) {
  return (
    <tr>
      <th>{field.name}</th>
      <td>{formatValue(field.value)}</td>
      <td className="muted">{field.type}</td>
      <td>
        <button type="button" className="btn btn-sm" onClick={() => onJump({ page: field.page, box: field.box })}>
          Evidence
        </button>
      </td>
    </tr>
  );
}

export function FieldsTab({ doc, onJump }: TabProps) {
  const extracted = Object.entries(doc.fields ?? {});
  const form = normalizeFacts(doc.facts).formFields;
  if (!extracted.length && !form.length) return <Empty>No extracted values or form fields in this result.</Empty>;
  return (
    <div className="tab-body">
      {extracted.length > 0 && (
        <section className="card">
          <h3>Extracted values</h3>
          <table className="kv-table">
            <tbody>
              {extracted.map(([name, f]) => (
                <ExtractedRow key={name} name={name} field={f} doc={doc} onJump={onJump} />
              ))}
            </tbody>
          </table>
        </section>
      )}
      {form.length > 0 && (
        <section className="card">
          <h3>Form fields (AcroForm)</h3>
          <table className="kv-table">
            <tbody>
              {form.map((f, i) => (
                <FormRow key={`${f.name}-${i}`} field={f} onJump={onJump} />
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
