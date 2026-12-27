"""
FormulaEvaluator — unit tests.

Tests cover:
  - Operator precedence (* / before + -)
  - Column reference replacement (colN with word boundaries)
  - Negative number handling
  - each_row, column_total, and single_cell scopes
"""

from decimal import Decimal

import pytest

from stirling.agents.ledger.validators import FormulaEvaluator, number_rows


@pytest.fixture
def evaluator() -> FormulaEvaluator:
    return FormulaEvaluator(tolerance=Decimal("0.01"))


# ---------------------------------------------------------------------------
# _safe_eval — operator precedence
# ---------------------------------------------------------------------------


def test_safe_eval_addition(evaluator: FormulaEvaluator) -> None:
    assert evaluator._safe_eval("2 + 3") == Decimal("5")


def test_safe_eval_multiplication_before_addition(evaluator: FormulaEvaluator) -> None:
    """2 + 3 * 4 should be 14, not 20."""
    assert evaluator._safe_eval("2 + 3 * 4") == Decimal("14")


def test_safe_eval_division_before_subtraction(evaluator: FormulaEvaluator) -> None:
    """10 - 6 / 2 should be 7, not 2."""
    assert evaluator._safe_eval("10 - 6 / 2") == Decimal("7")


def test_safe_eval_mixed_precedence(evaluator: FormulaEvaluator) -> None:
    """1 + 2 * 3 - 4 / 2 should be 1 + 6 - 2 = 5."""
    assert evaluator._safe_eval("1 + 2 * 3 - 4 / 2") == Decimal("5")


def test_safe_eval_all_multiplication(evaluator: FormulaEvaluator) -> None:
    assert evaluator._safe_eval("2 * 3 * 4") == Decimal("24")


def test_safe_eval_division_by_zero(evaluator: FormulaEvaluator) -> None:
    assert evaluator._safe_eval("10 / 0") is None


def test_safe_eval_negative_result(evaluator: FormulaEvaluator) -> None:
    assert evaluator._safe_eval("3 - 5") == Decimal("-2")


def test_safe_eval_leading_negative(evaluator: FormulaEvaluator) -> None:
    """Expressions starting with a negative number should work."""
    result = evaluator._safe_eval("-100 + 200")
    assert result == Decimal("100")


def test_safe_eval_empty(evaluator: FormulaEvaluator) -> None:
    assert evaluator._safe_eval("") is None


def test_safe_eval_single_number(evaluator: FormulaEvaluator) -> None:
    assert evaluator._safe_eval("42") == Decimal("42")


def test_safe_eval_decimal_numbers(evaluator: FormulaEvaluator) -> None:
    result = evaluator._safe_eval("1.5 * 2 + 0.5")
    assert result == Decimal("3.5")


# ---------------------------------------------------------------------------
# colN replacement — word boundary safety
# ---------------------------------------------------------------------------


def test_col1_does_not_corrupt_col12(evaluator: FormulaEvaluator) -> None:
    """col1 replacement must not alter col12."""
    csv = "a,b,c,d,e,f,g,h,i,j,k,l,m\n0,10,0,0,0,0,0,0,0,0,0,0,120\n"
    # col1=10, col12=120 → col12 - col1 should be 110
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="col0 = col12 - col1",
        scope="each_row",
        description="test",
    )
    # row 1: col0=0, expected=120-10=110 → discrepancy
    assert len(result) == 1
    assert result[0].expected == "110"


def test_col_replacement_adjacent_columns(evaluator: FormulaEvaluator) -> None:
    """col1 and col10 should both be replaced correctly."""
    csv = "a,b,c,d,e,f,g,h,i,j,k\n55,5,0,0,0,0,0,0,0,0,50\n"
    # col0=55, col1=5, col10=50 → col1 + col10 = 55
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="col0 = col1 + col10",
        scope="each_row",
        description="test",
    )
    assert result == []  # 5 + 50 = 55, matches col0


# ---------------------------------------------------------------------------
# each_row scope
# ---------------------------------------------------------------------------


def test_each_row_correct(evaluator: FormulaEvaluator) -> None:
    csv = "Item,Qty,Price,Total\nWidget,10,5,50\nGadget,3,20,60\n"
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="col3 = col1 * col2",
        scope="each_row",
        description="unit price check",
    )
    assert result == []


def test_each_row_error(evaluator: FormulaEvaluator) -> None:
    csv = "Item,Qty,Price,Total\nWidget,10,5,50\nGadget,3,20,99\n"
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="col3 = col1 * col2",
        scope="each_row",
        description="unit price check",
    )
    assert len(result) == 1
    assert result[0].expected == "60"
    assert result[0].stated == "99"


# ---------------------------------------------------------------------------
# column_total scope
# ---------------------------------------------------------------------------


def test_column_total_correct(evaluator: FormulaEvaluator) -> None:
    csv = "Name,Amount\nA,100\nB,200\nTotal,300\n"
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="sum",
        scope="column_total",
        description="total check",
        target_row=3,
        target_col=1,
    )
    assert result == []


def test_column_total_error(evaluator: FormulaEvaluator) -> None:
    csv = "Name,Amount\nA,100\nB,200\nTotal,400\n"
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="sum",
        scope="column_total",
        description="total check",
        target_row=3,
        target_col=1,
    )
    assert len(result) == 1
    assert result[0].expected == "300"


# ---------------------------------------------------------------------------
# single_cell scope
# ---------------------------------------------------------------------------


def test_single_cell_correct(evaluator: FormulaEvaluator) -> None:
    csv = "A,B,C\n10,20,30\n5,15,20\n15,35,50\n"
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="cell(3,2) = cell(1,2) + cell(2,2)",
        scope="single_cell",
        description="grand total",
    )
    assert result == []


def test_single_cell_error(evaluator: FormulaEvaluator) -> None:
    csv = "A,B,C\n10,20,30\n5,15,20\n15,35,99\n"
    result = evaluator.evaluate(
        page=0,
        table_csv=csv,
        formula="cell(3,2) = cell(1,2) + cell(2,2)",
        scope="single_cell",
        description="grand total",
    )
    assert len(result) == 1
    assert result[0].expected == "50"


def test_numbered_rows_are_the_rows_the_evaluator_checks(evaluator: FormulaEvaluator) -> None:
    table = '\nItem,Amount\n,\nMenus,400.00\n\n"Posters\n(A2)",300.00\nTOTAL,"1,700.00"\n'

    numbered = number_rows(table)
    found = evaluator.evaluate(0, table, "cell(3,1) = cell(1,1) + cell(2,1)", "single_cell", "Total")

    assert numbered.splitlines() == [
        "row 0: Item,Amount",
        "row 1: Menus,400.00",
        "row 2: Posters (A2),300.00",
        'row 3: TOTAL,"1,700.00"',
    ]
    assert [(d.stated, d.expected) for d in found] == [("1700.00", "700.00")]


@pytest.mark.parametrize(
    ("expr", "expected"),
    [
        ("(2 + 3) * 4", Decimal("20")),
        ("10 - (2 - 5)", Decimal("13")),
        ("2 * (3 + (4 - 1))", Decimal("12")),
        ("avg(1, 2)", None),
        ("2 ** 3", None),
        ("2 +", None),
        pytest.param("+".join(["1"] * 5000), None, id="too deep to evaluate"),
    ],
)
def test_safe_eval_honours_brackets_and_refuses_what_it_cannot_evaluate(
    evaluator: FormulaEvaluator, expr: str, expected: Decimal | None
) -> None:
    assert evaluator._safe_eval(expr) == expected


def test_a_negative_cell_stays_one_operand(evaluator: FormulaEvaluator) -> None:
    table = "Item,Amount\nSales,100.00\nRefund,(30.00)\nNet,130.00\n"

    assert evaluator.evaluate(0, table, "cell(3,1) = cell(1,1) - cell(2,1)", "single_cell", "Net") == []


@pytest.mark.parametrize(
    ("stated", "flagged"),
    [("33.3", False), ("33", False), ("33.33", False), ("33.4", True), ("34", True), ("33.35", True)],
)
def test_a_figure_rounded_to_the_precision_it_is_printed_at_is_correct(
    evaluator: FormulaEvaluator, stated: str, flagged: bool
) -> None:
    found = evaluator.evaluate(0, f"Part,Whole,%\n1,3,{stated}\n", "col2 = col0 / col1 * 100", "each_row", "Share")

    assert bool(found) is flagged


@pytest.mark.parametrize("total", ["300", "301"])
def test_a_column_total_adds_only_the_rows_its_formula_names(evaluator: FormulaEvaluator, total: str) -> None:
    table = f"Dine-in,100\nTakeaway,200\nRevenue,{total}\nRent,40\nWages,60\nCosts,100\n"

    revenue = evaluator.evaluate(0, table, "col1 = sum(col1, 0-1)", "column_total", "Revenue", None, 2, 1)
    costs = evaluator.evaluate(0, table, "cell(5,1) = sum(col1, 3-4)", "column_total", "Costs", None, 5, 1)

    assert [d.expected for d in revenue] == ([] if total == "300" else ["300"])
    assert costs == []


@pytest.mark.parametrize(
    ("table", "expected"),
    [
        ('Km,Liter,Schnitt\n2.846,"264,3","9,29"\n', []),
        ('Km,Liter,Schnitt\n2.846,"264,3","9,92"\n', [("9.92", "9.2867")]),
        ('Km,Litres,Average\n"2,846",264.3,9.29\n', []),
        ("Km,Litres,Average\n2'846,264.3,9.29\n", []),
        ("Km,Litres,Average\n2’846,264.3,9.92\n", [("9.92", "9.2867")]),
    ],
)
def test_numbers_are_read_in_the_convention_the_table_uses(
    evaluator: FormulaEvaluator, table: str, expected: list[tuple[str, str]]
) -> None:
    found = evaluator.evaluate(0, table, "col2 = col1 / col0 * 100", "each_row", "Litres per 100 km")

    assert [(d.stated, d.expected[:6]) for d in found] == expected


@pytest.mark.parametrize(("gross", "errors"), [("1’190,00", 0), ("1'190,00", 0), ("1’910,00", 1)])
def test_apostrophe_grouping_is_read_alongside_decimal_commas(
    evaluator: FormulaEvaluator, gross: str, errors: int
) -> None:
    table = f'Item,Net,Tax,Gross\nPosters,"1’000,00","190,00","{gross}"\n'

    assert len(evaluator.evaluate(0, table, "col3 = col1 + col2", "each_row", "gross")) == errors


def test_dates_do_not_stop_decimal_commas_being_recognised(evaluator: FormulaEvaluator) -> None:
    table = 'Datum,Netto,MwSt.,Brutto\n12.03.2026,"1.000,00 €","190,00 €","1.190,00 €"\n'

    assert evaluator.evaluate(0, table, "col3 = col1 + col2", "each_row", "Brutto") == []
