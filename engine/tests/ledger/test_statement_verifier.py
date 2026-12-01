from stirling.agents.ledger.agent import StatementCheck


def test_statement_check_asks_for_the_working_before_the_verdict() -> None:
    fields = list(StatementCheck.model_json_schema()["properties"])

    assert fields.index("explanation") < fields.index("expected_result") < fields.index("is_valid")
