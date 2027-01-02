"""
ArithmeticScanner — finds and verifies inline arithmetic expressions in text.

Targets patterns commonly found in financial documents:
  "100 + 200 + 150 = 450"
  "Total: 1,250 (500 + 400 + 350)"
  "Net profit of £1,200 (£2,000 revenue less £800 costs)"

All arithmetic is performed in Decimal. The scanner does not use an LLM —
it is a deterministic regex-and-eval pipeline.
"""

from __future__ import annotations

import logging
import re
from decimal import Decimal, InvalidOperation

from stirling.contracts.ledger import Discrepancy, DiscrepancyKind, Severity

from ._parsing import to_decimal as _to_decimal

logger = logging.getLogger(__name__)

# Sign may sit before or after the currency symbol so both -£100 and £-100 parse.
# Only one way to match each number, or a long run of signs backtracks forever.
_NUM = r"(?:[-−]?[£$€¥]?|[£$€¥][-−])[\d,]+(?:\.\d+)?"
# "/" needs spaces around it: 12/2026 and 50/200 are dates and fractions.
_OP = r"(?:[+\-−×*÷]|(?<=\s)/(?=\s))"
_EXPR = rf"{_NUM}(?:\s*{_OP}\s*{_NUM})+"
# Stays on one line, so a bullet or signed amount below the sum is not part of it.
_RHS = rf"{_NUM}(?:[ \t]*{_OP}[ \t]*{_NUM})*"

# "A + B + C = D" or "A + B = C × D", with arbitrary spacing
_EQUALS_EXPR = re.compile(
    rf"({_EXPR})\s*=\s*({_RHS})",
    re.IGNORECASE,
)

# "Total: X (A + B + C)" — the total comes before the addends
_TOTAL_THEN_ADDENDS = re.compile(
    rf"(?:total|sum|grand total|subtotal)\s*[:\-]?\s*({_NUM})\s*\(({_EXPR})\)",
    re.IGNORECASE,
)

# The result goes on in a way _RHS can't read ("= 25%", "= 100/4", "= 200 / 2 × ((1 + 1))").
# One class between the operator and the digit: adjacent runs that both match spaces backtrack quadratically.
_UNREAD_RESULT = re.compile(r"[ \t]*(?:%|[+\-−×*÷/][ \t(\-−£$€¥]*\d)")

_OPERATOR_CHARS = frozenset("+-−×*÷/")
_OPERAND_END_CHARS = frozenset("0123456789)]%£$€¥")
_NORMALIZE = str.maketrans({"−": "-", "×": "*", "÷": "/"})
_TOKEN = re.compile(r"\d+(?:\.\d+)?|[+\-*/]")
_CURRENCY_OR_SEPARATOR = re.compile(r"[£$€¥,\s]")


def _parse(token: str) -> Decimal | None:
    """Parse a regex-matched token to Decimal."""
    return _to_decimal(token.replace("−", "-"))


def _skip_spaces_back(text: str, i: int) -> int:
    while i >= 0 and text[i] in " \t":
        i -= 1
    return i


def _continues_previous_expression(text: str, start: int) -> bool:
    """
    True when *start* sits in the tail of a longer calculation.

    A dash with no operand before it on the same line is a bullet or a label.
    """
    i = _skip_spaces_back(text, start - 1)
    if i < 0 or text[i] not in _OPERATOR_CHARS:
        return False
    i = _skip_spaces_back(text, i - 1)
    return i >= 0 and text[i] in _OPERAND_END_CHARS


def _allowed_difference(expr: str, stated: str, tolerance: Decimal) -> Decimal:
    """A division may be stated rounded, so allow half a unit of the last digit shown."""
    if not re.search(r"[÷/]", expr) or not re.fullmatch(_NUM, stated):
        return tolerance
    decimals = len(stated.partition(".")[2])
    return max(tolerance, Decimal(5).scaleb(-decimals - 1))


def _eval_expression(expr: str) -> Decimal | None:
    """
    Evaluate an expression with unary signs and * / before + -.

    Returns None if the expression cannot be parsed.
    """
    cleaned = _CURRENCY_OR_SEPARATOR.sub("", expr.translate(_NORMALIZE).strip())
    if not cleaned:
        return None

    tokens = _TOKEN.findall(cleaned)
    if "".join(tokens) != cleaned:
        return None

    values: list[Decimal] = []
    ops: list[str] = []
    expect_value = True
    i = 0
    while i < len(tokens):
        if expect_value:
            sign = 1
            while i < len(tokens) and tokens[i] in "+-":
                if tokens[i] == "-":
                    sign *= -1
                i += 1
            if i >= len(tokens) or tokens[i] in "+-*/":
                return None
            try:
                values.append(Decimal(tokens[i]) * sign)
            except InvalidOperation:
                return None
            expect_value = False
            i += 1
            continue

        tok = tokens[i]
        if tok not in "+-*/":
            return None
        ops.append(tok)
        expect_value = True
        i += 1

    if expect_value or not values or len(ops) != len(values) - 1:
        return None

    j = 0
    while j < len(ops):
        if ops[j] in "*/":
            if ops[j] == "*":
                values[j] = values[j] * values[j + 1]
            elif values[j + 1] == 0:
                return None
            else:
                values[j] = values[j] / values[j + 1]
            del values[j + 1]
            del ops[j]
        else:
            j += 1

    result = values[0]
    for op, value in zip(ops, values[1:], strict=True):
        if op == "+":
            result += value
        elif op == "-":
            result -= value
        else:
            return None
    return result


class ArithmeticScanner:
    """
    Scans a block of text for arithmetic expressions and checks them.

    Parameters
    ----------
    tolerance:
        Maximum absolute difference before an expression is flagged as wrong.
    """

    def __init__(self, tolerance: Decimal = Decimal("0.01")) -> None:
        self.tolerance = tolerance

    def scan(self, page: int, text: str) -> list[Discrepancy]:
        """
        Find all verifiable arithmetic expressions in *text* and return
        a Discrepancy for each one that does not balance within tolerance.
        """
        discrepancies: list[Discrepancy] = []
        discrepancies.extend(self._check_equals_expressions(page, text))
        discrepancies.extend(self._check_total_then_addends(page, text))
        return discrepancies

    def _check_equals_expressions(self, page: int, text: str) -> list[Discrepancy]:
        """Handle patterns like '100 + 200 = 300'."""
        found: list[Discrepancy] = []
        for match in _EQUALS_EXPR.finditer(text):
            if _continues_previous_expression(text, match.start()) or _UNREAD_RESULT.match(text, match.end()):
                continue

            expr_str = match.group(1)
            stated_str = match.group(2)

            computed = _eval_expression(expr_str)
            stated = _eval_expression(stated_str)
            if computed is None or stated is None:
                continue

            if abs(computed - stated) > _allowed_difference(expr_str, stated_str, self.tolerance):
                found.append(
                    Discrepancy(
                        page=page,
                        kind=DiscrepancyKind.ARITHMETIC,
                        severity=Severity.ERROR,
                        description=f"Arithmetic error: {expr_str.strip()} should equal {computed}, not {stated}",
                        stated=str(stated),
                        expected=str(computed),
                        context=match.group(0),
                    )
                )
        return found

    def _check_total_then_addends(self, page: int, text: str) -> list[Discrepancy]:
        """Handle patterns like 'Total: 450 (100 + 200 + 150)'."""
        found: list[Discrepancy] = []
        for match in _TOTAL_THEN_ADDENDS.finditer(text):
            stated_str = match.group(1)
            expr_str = match.group(2)

            stated = _parse(stated_str)
            computed = _eval_expression(expr_str)
            if stated is None or computed is None:
                continue

            if abs(computed - stated) > _allowed_difference(expr_str, stated_str, self.tolerance):
                found.append(
                    Discrepancy(
                        page=page,
                        kind=DiscrepancyKind.ARITHMETIC,
                        severity=Severity.ERROR,
                        description=f"Stated total {stated} does not match addends ({expr_str.strip()} = {computed})",
                        stated=str(stated),
                        expected=str(computed),
                        context=match.group(0),
                    )
                )
        return found
