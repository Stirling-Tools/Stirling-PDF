from __future__ import annotations

import json
from collections.abc import Sequence

import pytest
from pydantic import SecretStr
from pydantic_ai.messages import ModelMessage, ModelResponse, RetryPromptPart, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from stirling.agents.app_navigator import (
    AppNavigatorAgent,
    _checkbox_fields,
    _chosen_settings,
    _PlannedAction,
    _PlannedOpenTool,
    plan_problems,
)
from stirling.contracts import (
    GoToPageAction,
    OpenToolAction,
    OrchestratorRequest,
    SelectFilesAction,
    WorkbenchFile,
    WorkbenchState,
)
from stirling.models import ToolEndpoint
from stirling.models.tool_models import AddPasswordParams, CompressPdfParams
from stirling.services.runtime import AppRuntime


def _request(message: str = "open compress for this") -> OrchestratorRequest:
    return OrchestratorRequest(
        user_message=message,
        enabled_endpoints=[ToolEndpoint.COMPRESS_PDF, ToolEndpoint.ROTATE_PDF],
        workbench=WorkbenchState(
            view="viewer",
            files=[
                WorkbenchFile(id="f-invoice", name="invoice.pdf", selected=True, page_count=3),
                WorkbenchFile(id="f-report", name="report.pdf", page_count=12),
            ],
        ),
    )


def test_a_plan_naming_only_open_files_and_available_tools_has_no_problems() -> None:
    actions: list[_PlannedAction] = [
        _PlannedOpenTool(operation=ToolEndpoint.COMPRESS_PDF, file_ids=["f-invoice"]),
        GoToPageAction(file_id="f-report", page=12),
    ]

    assert plan_problems(_request(), actions) == []


def test_unknown_files_pages_past_the_end_and_disabled_tools_are_reported() -> None:
    actions: list[_PlannedAction] = [
        _PlannedOpenTool(operation=ToolEndpoint.OCR_PDF, file_ids=["f-invoice"]),
        SelectFilesAction(file_ids=["f-missing"]),
        GoToPageAction(file_id="f-invoice", page=4),
    ]

    assert plan_problems(_request(), actions) == [
        f"action 1: {ToolEndpoint.OCR_PDF.value} is not available",
        "action 2: no open file has id f-missing",
        "action 3: page 4 is past the end (3 pages)",
    ]


def test_only_the_settings_the_model_chose_are_sent_and_never_a_secret() -> None:
    compress = CompressPdfParams.model_validate({"expectedOutputSize": "10MB"})
    password = AddPasswordParams.model_validate({"password": "hunter2", "preventPrinting": True})

    assert _chosen_settings(compress) == {"expectedOutputSize": "10MB"}
    assert _chosen_settings(password) == {"preventPrinting": True}
    assert isinstance(password.password, SecretStr)


def test_the_settings_step_is_told_which_settings_are_checkboxes() -> None:
    assert _checkbox_fields(ToolEndpoint.COMPRESS_PDF) == ["grayscale", "lineArt", "linearize", "normalize"]


def _planner(plans: Sequence[object]) -> FunctionModel:
    def respond(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        retries = sum(isinstance(part, RetryPromptPart) for message in messages for part in message.parts)
        return ModelResponse(parts=[TextPart(json.dumps(plans[retries]))])

    return FunctionModel(respond)


def _parameters(settings: dict[str, object]) -> FunctionModel:
    return FunctionModel(lambda _messages, _info: ModelResponse(parts=[TextPart(json.dumps(settings))]))


@pytest.mark.anyio
async def test_open_tool_comes_back_with_the_file_and_the_chosen_settings(runtime: AppRuntime) -> None:
    navigator = AppNavigatorAgent(runtime)
    plan = {
        "message": "Opened Compress on invoice.pdf with a 10 MB target.",
        "actions": [{"type": "open_tool", "operation": ToolEndpoint.COMPRESS_PDF.value, "fileIds": ["f-invoice"]}],
    }

    with (
        navigator.planner.override(model=_planner([plan])),
        navigator.parameters.override(model=_parameters({"expectedOutputSize": "10MB"})),
    ):
        response = await navigator.orchestrate(_request("compress this for email"))

    assert response.message == plan["message"]
    assert response.actions == [
        OpenToolAction(
            operation=ToolEndpoint.COMPRESS_PDF,
            file_ids=["f-invoice"],
            parameters={"expectedOutputSize": "10MB"},
        )
    ]


@pytest.mark.anyio
async def test_a_made_up_file_id_is_sent_back_to_the_model_before_anything_reaches_the_screen(
    runtime: AppRuntime,
) -> None:
    navigator = AppNavigatorAgent(runtime)
    wrong = {"message": "Showing page 2.", "actions": [{"type": "go_to_page", "fileId": "invoice.pdf", "page": 2}]}
    right = {"message": "Showing page 2.", "actions": [{"type": "go_to_page", "fileId": "f-invoice", "page": 2}]}

    with navigator.planner.override(model=_planner([wrong, right])):
        response = await navigator.orchestrate(_request("show me page 2"))

    assert response.actions == [GoToPageAction(file_id="f-invoice", page=2)]
