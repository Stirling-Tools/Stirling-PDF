"""Shared parsing helpers for ledger validators."""

from __future__ import annotations

import csv
import io
import re
from decimal import Decimal, InvalidOperation

# Strip common currency symbols and thousands separators before parsing.
STRIP_PATTERN = re.compile(r"[£$€¥,\s]|(?<=\d)['’](?=\d{3})")

_NOT_DIGITS = re.compile(r"[£$€¥()\s+-]|(?<=\d)['’](?=\d{3})")
_COMMA_DECIMAL = re.compile(r"(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?")
_POINT_DECIMAL = re.compile(r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?")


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


def printed_unit(figure: Decimal) -> Decimal:
    """The value of the last digit ``figure`` is printed with: 0.1 for 88.9, and 1 for 1200."""
    exponent = figure.as_tuple().exponent
    return Decimal(1).scaleb(min(exponent, 0)) if isinstance(exponent, int) else Decimal(0)


def parse_csv(table_csv: str) -> list[list[str]]:
    """Parse a CSV string into rows, dropping completely empty rows."""
    reader = csv.reader(io.StringIO(table_csv.strip()))
    return [row for row in reader if any(cell.strip() for cell in row)]


def normalise_decimal_commas(rows: list[list[str]]) -> list[list[str]]:
    """``rows`` with ``1.234,56`` rewritten as ``1234.56``, if the table writes decimals with a comma.

    Decided for the whole table, because ``2.846`` alone could be either convention. Cells that
    fit only one convention, such as ``9,29`` or ``264.3``, settle it by majority.
    """
    shapes = [_NOT_DIGITS.sub("", cell) for row in rows for cell in row]
    comma = {s for s in shapes if _COMMA_DECIMAL.fullmatch(s)}
    point = {s for s in shapes if _POINT_DECIMAL.fullmatch(s)}
    if sum(s in comma - point for s in shapes) <= sum(s in point - comma for s in shapes):
        return rows
    return [
        [c.replace(".", "").replace(",", ".") if _NOT_DIGITS.sub("", c) in comma else c for c in row] for row in rows
    ]


def readings(figure: str) -> set[Decimal]:
    """What ``figure`` is worth in each convention it fits, for text with no table to settle which."""
    digits = re.sub(r"['’]", "", figure)
    found: set[Decimal] = set()
    if _POINT_DECIMAL.fullmatch(digits):
        found.add(Decimal(digits.replace(",", "")))
    if _COMMA_DECIMAL.fullmatch(digits):
        found.add(Decimal(digits.replace(".", "").replace(",", ".")))
    return found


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
