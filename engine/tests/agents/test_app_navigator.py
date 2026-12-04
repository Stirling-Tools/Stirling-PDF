from __future__ import annotations

import json
from collections.abc import Sequence

import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, RetryPromptPart, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from stirling.agents import OrchestratorAgent
from stirling.agents.app_navigator import (
    AppNavigatorAgent,
    FileCriteria,
    PlannedAction,
    matching_files,
    plan_problems,
)
from stirling.contracts import (
    AppTool,
    LibraryFile,
    LoadFilesAction,
    OpenToolAction,
    OrchestratorRequest,
    UiActionsResponse,
    WorkbenchState,
)
from stirling.services.runtime import AppRuntime

LIBRARY = [
    LibraryFile(
        id="inv-1", name="kestrel-invoice.pdf", labels=["Invoice"], categories=["Financial"], added="2026-11-28"
    ),
    LibraryFile(id="inv-2", name="acme-invoice.pdf", labels=["Invoice"], categories=["Financial"], added="2026-10-02"),
    LibraryFile(id="nda-1", name="acme-nda.pdf", labels=["Contract", "NDA"], categories=["Legal"], added="2026-11-30"),
    LibraryFile(id="memo", name="hr-memo.pdf", labels=["Memo"], categories=["Correspondence"], added="2026-11-29"),
    LibraryFile(id="misc", name="notes.pdf", added="2026-11-29"),
]


def _request(message: str = "load all my invoices") -> OrchestratorRequest:
    return OrchestratorRequest(
        user_message=message,
        workbench=WorkbenchState(
            view="viewer",
            library=LIBRARY,
            tools=[AppTool(id="sign", name="Sign"), AppTool(id="compress", name="Compress")],
        ),
    )


def _ids(files: list[LibraryFile]) -> list[str]:
    return [file.id for file in files]


def test_a_label_brings_every_file_carrying_it_whatever_the_case() -> None:
    assert _ids(matching_files(LIBRARY, FileCriteria(labels=["invoice"]))) == ["inv-1", "inv-2"]


def test_a_category_brings_every_file_in_it_and_combines_with_labels_as_either() -> None:
    assert _ids(matching_files(LIBRARY, FileCriteria(categories=["correspondence"]))) == ["memo"]
    assert _ids(matching_files(LIBRARY, FileCriteria(categories=["Correspondence"], labels=["NDA"]))) == [
        "nda-1",
        "memo",
    ]


def test_every_criterion_set_must_hold() -> None:
    criteria = FileCriteria(labels=["Invoice", "NDA"], name_contains="ACME", added_since="2026-11-01")

    assert _ids(matching_files(LIBRARY, criteria)) == ["nda-1"]


def test_a_plan_naming_a_missing_tool_or_label_or_matching_nothing_is_sent_back() -> None:
    actions: list[PlannedAction] = [
        OpenToolAction(tool="kickMember"),
        FileCriteria(labels=["Receipt"]),
        FileCriteria(name_contains="payroll"),
        FileCriteria(),
    ]

    assert plan_problems(_request(), actions) == [
        "action 1: there is no tool with id 'kickMember'",
        "action 2: no file has the label or category Receipt; use the names exactly as listed",
        "action 3: no library file matches; drop it and tell the user",
        "action 4: give at least one criterion",
    ]


def _planner(plans: Sequence[object]) -> FunctionModel:
    def respond(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        retries = sum(isinstance(part, RetryPromptPart) for message in messages for part in message.parts)
        return ModelResponse(parts=[TextPart(json.dumps(plans[retries]))])

    return FunctionModel(respond)


@pytest.mark.anyio
async def test_criteria_come_back_as_the_exact_files_and_tools_pass_through(runtime: AppRuntime) -> None:
    navigator = AppNavigatorAgent(runtime)
    plan = {
        "message": "Loaded your invoices and opened Sign.",
        "actions": [{"type": "load_files", "labels": ["Invoice"]}, {"type": "open_tool", "tool": "sign"}],
    }

    with navigator.planner.override(model=_planner([plan])):
        response = await navigator.orchestrate(_request("load my invoices and open sign"))

    assert response.message == plan["message"]
    assert response.actions == [LoadFilesAction(file_ids=["inv-1", "inv-2"]), OpenToolAction(tool="sign")]


@pytest.mark.anyio
async def test_a_made_up_label_goes_back_to_the_model_before_anything_reaches_the_screen(
    runtime: AppRuntime,
) -> None:
    navigator = AppNavigatorAgent(runtime)
    wrong = {"message": "Loading receipts.", "actions": [{"type": "load_files", "labels": ["Receipts"]}]}
    no_actions: list[object] = []
    right = {"message": "You have no receipts in your library.", "actions": no_actions}

    with navigator.planner.override(model=_planner([wrong, right])):
        response = await navigator.orchestrate(_request("load my receipts"))

    assert response.actions == []
    assert response.message == right["message"]


@pytest.mark.anyio
async def test_the_router_answers_in_one_model_call_with_files_resolved(runtime: AppRuntime) -> None:
    orchestrator = OrchestratorAgent(runtime)
    calls: list[int] = []

    def act(_messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        calls.append(1)
        assert "act_in_app" in [tool.name for tool in info.output_tools]
        return ModelResponse(
            parts=[
                ToolCallPart(
                    "act_in_app",
                    {"message": "Loaded your invoices.", "actions": [{"type": "load_files", "labels": ["Invoice"]}]},
                )
            ]
        )

    with orchestrator.agent.override(model=FunctionModel(act)):
        response = await orchestrator.handle(_request())

    assert calls == [1]
    assert isinstance(response, UiActionsResponse)
    assert response.actions == [LoadFilesAction(file_ids=["inv-1", "inv-2"])]
