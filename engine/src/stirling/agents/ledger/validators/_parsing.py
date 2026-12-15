"""Shared parsing helpers for ledger validators."""

from __future__ import annotations

import csv
import io
import re
from decimal import Decimal, InvalidOperation

# Strip common currency symbols and thousands separators before parsing.
STRIP_PATTERN = re.compile(r"[£$€¥,\s]")


def to_decimal(raw: str) -> Decimal | None:
    """Parse a cell value to Decimal, returning None for non-numeric cells."""
    cleaned = STRIP_PATTERN.sub("", raw.strip())
    if not cleaned or cleaned in {"-", "—", "n/a", "N/A", "na", "NA"}:
        return None
    # Handle parenthesised negatives: (123.45) → -123.45
    if cleaned.startswith("(") and cleaned.endswith(")"):
        cleaned = "-" + cleaned[1:-1]
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def parse_csv(table_csv: str) -> list[list[str]]:
    """Parse a CSV string into rows, dropping completely empty rows."""
    reader = csv.reader(io.StringIO(table_csv.strip()))
    return [row for row in reader if any(cell.strip() for cell in row)]


def number_rows(table_csv: str) -> str:
    """The table as one CSV line per row, each labelled with the index ``parse_csv`` gives that row.

    The labels must come from ``parse_csv``, which drops blank rows: a formula is evaluated against
    those indexes, so any other count checks the wrong row and reports a correct table as wrong.
    """
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    for index, row in enumerate(parse_csv(table_csv)):
        out.write(f"row {index}: ")
        writer.writerow(" ".join(cell.split()) for cell in row)
    return out.getvalue()
