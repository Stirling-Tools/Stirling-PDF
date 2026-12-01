from __future__ import annotations

from decimal import Decimal

import pytest

from stirling.agents.ledger.agent import StatementCheck, statement_holds

TOLERANCE = Decimal("0.01")


def _check(expected: str, stated: str, *, is_valid: bool) -> StatementCheck:
    return StatementCheck(
        claim="claim",
        verification="other",
        explanation="working",
        expected_result=expected,
        actual_claim=stated,
        is_valid=is_valid,
    )


@pytest.mark.parametrize(
    ("expected", "stated", "model_says", "holds"),
    [
        ("373.45", "TOTAL CLAIMED 373.45", False, True),
        ("1,146.00", "TOTAL DUE (GBP) 1,164.00", True, False),
        ("8.15", "Average 8.3", True, False),
        ("12.5%", "Revenue grew 12%", False, True),
        ("30.1%", "Services 31.1%", True, False),
    ],
)
def test_single_numbers_are_compared_in_python(expected: str, stated: str, model_says: bool, holds: bool) -> None:
    assert statement_holds(_check(expected, stated, is_valid=model_says), TOLERANCE) is holds


@pytest.mark.parametrize(
    ("expected", "stated"),
    [
        ("8.15, which rounds to 8.2", "Average 8.3"),
        ("costs rose in March", "Costs decreased month on month"),
        ("12.5%", "GBP 48.6m"),
    ],
)
def test_the_model_verdict_stands_when_values_are_not_single_comparable_numbers(expected: str, stated: str) -> None:
    assert statement_holds(_check(expected, stated, is_valid=True), TOLERANCE) is True
    assert statement_holds(_check(expected, stated, is_valid=False), TOLERANCE) is False
