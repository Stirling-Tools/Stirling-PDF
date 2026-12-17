"""AcroForm pre-fill with pypdf: text and choice values, checkboxes by their on-state."""
import io

from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject


def _on_state(field):
    states = [s for s in field.get("/_States_", []) if s != "/Off"]
    return states[0] if states else "/Yes"


def fill(data, values):
    """values: {field name: str | bool}. Returns (PDF bytes, report)."""
    reader = PdfReader(io.BytesIO(data))
    fields = reader.get_fields() or {}
    writer = PdfWriter(clone_from=reader)
    applied, skipped, prepared = [], [], {}
    for name, value in values.items():
        f = fields.get(name)
        if f is None:
            skipped.append({"name": name, "reason": "no such field"}); continue
        ft = f.get("/FT")
        if ft == "/Sig":
            skipped.append({"name": name, "reason": "signature fields are never filled"}); continue
        if ft == "/Btn":
            prepared[name] = NameObject(_on_state(f) if value in (True, "true", "on", "yes") else "/Off")
        else:
            prepared[name] = "" if value is None else str(value)
        applied.append({"name": name, "value": value})
    for page in writer.pages:
        writer.update_page_form_field_values(page, prepared, auto_regenerate=False)
    writer.set_need_appearances_writer(True)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue(), {"applied": applied, "skipped": skipped}
