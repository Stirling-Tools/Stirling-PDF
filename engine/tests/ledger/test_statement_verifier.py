import pytest
from pydantic_ai.exceptions import UnexpectedModelBehavior
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    SystemPromptPart,
    TextPart,
    ToolCallPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from stirling.agents.ledger import MathAuditorAgent
from stirling.agents.ledger.agent import StatementCheck, repeats_a_tally
from stirling.config.settings import AppSettings
from stirling.contracts.ledger import Discrepancy, DiscrepancyKind, Evidence, Folio, Severity, Verdict
from stirling.services.runtime import build_runtime

CHECK_PRINTED_TOTALS = "Printed totals are claims too"
INVOICE_TABLE = 'Item,Amount\nMenus,400.00\nPosters,300.00\nTOTAL DUE (GBP),"1,164.00"'


def _failed(stated: str, expected: str = "x") -> StatementCheck:
    return StatementCheck(
        claim="claim",
        verification="other",
        explanation="working",
        expected_result=expected,
        actual_claim=stated,
        is_valid=False,
    )


def test_statement_check_asks_for_the_working_before_the_verdict() -> None:
    fields = list(StatementCheck.model_json_schema()["properties"])

    assert fields.index("explanation") < fields.index("expected_result") < fields.index("is_valid")


@pytest.mark.parametrize(
    ("stated", "expected", "repeats"),
    [
        ("TOTAL DUE (GBP) 1,164.00", "955.00 + 191.00 = 1,146.00", True),
        ("1164", "1146", True),
        ("an average of 1,164.00", "582.00", False),
        ("Subtotal 955.00", "1,146.00", False),
        ("grew 1164%", "1,146.00", False),
    ],
)
def test_a_statement_repeats_a_tally_only_when_both_figures_match(stated: str, expected: str, repeats: bool) -> None:
    tally = Discrepancy(
        page=0,
        kind=DiscrepancyKind.TALLY,
        severity=Severity.ERROR,
        description="Total due",
        stated="1164.00",
        expected="1146.00",
    )

    assert repeats_a_tally(_failed(stated, expected), [tally]) is repeats
    assert not repeats_a_tally(_failed(stated, expected), [])


@pytest.mark.parametrize(
    ("stated", "expected", "repeats"),
    [
        ("zzgl. 19 % MwSt. 724,44 €", "742,44 €", True),
        ("VAT 724.44.", "3,907.60 x 0.19 = 742.444", True),
        ("VAT CHF 724.44", "742.45", False),
    ],
)
def test_a_statement_repeats_a_tally_however_its_figures_are_written(stated: str, expected: str, repeats: bool) -> None:
    tally = Discrepancy(
        page=0,
        kind=DiscrepancyKind.TALLY,
        severity=Severity.ERROR,
        description="VAT",
        stated="724.44",
        expected="742.4440",
    )

    assert repeats_a_tally(_failed(stated, expected), [tally]) is repeats


def test_a_statement_repeats_a_tally_written_with_apostrophes() -> None:
    tally = Discrepancy(
        page=0,
        kind=DiscrepancyKind.TALLY,
        severity=Severity.ERROR,
        description="Total",
        stated="8376.20",
        expected="7476.20",
    )

    assert repeats_a_tally(_failed("Total including VAT 8'376.20", "7’476.20"), [tally])


@pytest.mark.anyio
@pytest.mark.parametrize(("tables", "checks_printed_totals"), [(None, True), ([INVOICE_TABLE], False)])
async def test_printed_totals_are_checked_only_on_pages_without_tables(
    app_settings: AppSettings, tables: list[str] | None, checks_printed_totals: bool
) -> None:
    system_prompts: list[str] = []

    def no_claims(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        first = messages[0]
        assert isinstance(first, ModelRequest)
        system_prompts.extend(p.content for p in first.parts if isinstance(p, SystemPromptPart))
        return ModelResponse(parts=[ToolCallPart(tool_name=info.output_tools[0].name, args={"statements": []})])

    auditor = MathAuditorAgent(build_runtime(app_settings, fast_model=FunctionModel(no_claims)))

    await auditor._verify_statements(Folio(page=0, text="TOTAL DUE 12.00", tables=tables))

    assert any(CHECK_PRINTED_TOTALS in prompt for prompt in system_prompts) is checks_printed_totals


def _audit_model(formulas: list[dict[str, object]] | None, statement: dict[str, object]) -> FunctionModel:
    """Answers every auditor prompt; ``formulas=None`` makes formula inference fail."""

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if not info.output_tools:
            return ModelResponse(parts=[TextPart("summary")])
        tool = info.output_tools[0]
        properties = tool.parameters_json_schema["properties"]
        if "formulas" in properties:
            if formulas is None:
                raise UnexpectedModelBehavior("no formulas")
            args: dict[str, object] = {"formulas": formulas}
        elif "statements" in properties:
            args = {"statements": [statement]}
        else:
            args = {"figures": []}
        return ModelResponse(parts=[ToolCallPart(tool_name=tool.name, args=args)])

    return FunctionModel(respond)


async def _audit(app_settings: AppSettings, model: FunctionModel) -> Verdict:
    auditor = MathAuditorAgent(build_runtime(app_settings, fast_model=model))
    folio = Folio(page=0, text="Menus 400.00, posters 300.00, total due 1,164.00", tables=[INVOICE_TABLE])
    return await auditor.audit(Evidence(session_id="s", folios=[folio], round=1))


TOTAL_FORMULA: dict[str, object] = {
    "description": "Total due",
    "formula": "cell(3,1) = cell(1,1) + cell(2,1)",
    "scope": "single_cell",
    "target_row": 3,
    "target_col": 1,
}
WRONG_TOTAL = _failed("TOTAL DUE (GBP) 1,164.00", expected="400.00 + 300.00 = 700.00").model_dump()
WRONG_AVERAGE = _failed("the average item cost 300.00", expected="350.00").model_dump()


@pytest.mark.anyio
async def test_a_wrong_total_the_formula_check_reported_is_not_repeated(app_settings: AppSettings) -> None:
    verdict = await _audit(app_settings, _audit_model([TOTAL_FORMULA], WRONG_TOTAL))

    assert [d.kind for d in verdict.discrepancies] == [DiscrepancyKind.TALLY]


@pytest.mark.anyio
@pytest.mark.parametrize("formulas", [None, []], ids=["inference failed", "no formulas found"])
async def test_a_wrong_table_total_the_formula_check_missed_is_reported(
    app_settings: AppSettings, formulas: list[dict[str, object]] | None
) -> None:
    verdict = await _audit(app_settings, _audit_model(formulas, WRONG_TOTAL))

    assert [d.kind for d in verdict.discrepancies] == [DiscrepancyKind.STATEMENT]
    assert not verdict.clean


@pytest.mark.anyio
async def test_a_wrong_claim_sharing_a_figure_with_an_unrelated_cell_is_reported(app_settings: AppSettings) -> None:
    verdict = await _audit(app_settings, _audit_model([], WRONG_AVERAGE))

    assert [d.stated for d in verdict.discrepancies] == ["the average item cost 300.00"]
    assert not verdict.clean


@pytest.mark.anyio
async def test_formula_inference_is_given_numbered_rows(app_settings: AppSettings) -> None:
    prompts: list[str] = []

    def no_formulas(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        first = messages[0]
        assert isinstance(first, ModelRequest)
        prompts.extend(str(p.content) for p in first.parts if isinstance(p, UserPromptPart))
        return ModelResponse(parts=[ToolCallPart(tool_name=info.output_tools[0].name, args={"formulas": []})])

    auditor = MathAuditorAgent(build_runtime(app_settings, fast_model=FunctionModel(no_formulas)))

    await auditor._infer_formulas(INVOICE_TABLE)

    assert 'row 3: TOTAL DUE (GBP),"1,164.00"' in prompts[0]
