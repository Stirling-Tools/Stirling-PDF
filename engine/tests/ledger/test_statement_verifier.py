import pytest
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, SystemPromptPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from stirling.agents.ledger import MathAuditorAgent
from stirling.agents.ledger.agent import StatementCheck, restates_a_table_cell
from stirling.config.settings import AppSettings
from stirling.contracts.ledger import Folio
from stirling.services.runtime import build_runtime

CHECK_PRINTED_TOTALS = "Printed totals are claims too"
INVOICE_TABLE = 'Item,Amount\nMenus,400.00\nPosters,300.00\nTOTAL DUE (GBP),"1,164.00"'


def _failed(stated: str) -> StatementCheck:
    return StatementCheck(
        claim="claim",
        verification="other",
        explanation="working",
        expected_result="x",
        actual_claim=stated,
        is_valid=False,
    )


def test_statement_check_asks_for_the_working_before_the_verdict() -> None:
    fields = list(StatementCheck.model_json_schema()["properties"])

    assert fields.index("explanation") < fields.index("expected_result") < fields.index("is_valid")


@pytest.mark.parametrize(
    ("stated", "tables", "restates"),
    [
        ("TOTAL DUE (GBP) 1,164.00", [INVOICE_TABLE], True),
        ("400.00", [INVOICE_TABLE], True),
        ("TOTAL DUE (GBP) 1,164.00", [], False),
        ("Revenue grew 400%", [INVOICE_TABLE], False),
        ("Summary revenue 48.6m", [INVOICE_TABLE], False),
    ],
)
def test_a_failed_statement_about_a_table_cell_is_left_to_the_formula_check(
    stated: str, tables: list[str], restates: bool
) -> None:
    assert restates_a_table_cell(_failed(stated), tables) is restates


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
