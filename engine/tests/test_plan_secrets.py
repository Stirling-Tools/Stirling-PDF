"""Passwords in a plan reach the caller that runs it, and nothing else."""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable, Iterator

import pytest
from conftest import build_app_settings
from fastapi.testclient import TestClient
from pydantic import SecretStr
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from stirling.agents import PdfEditAgent, PdfEditParameterSelector, PdfEditPlanSelection, UserSpecAgent
from stirling.agents.pdf_edit import REDACTED_PASSWORD
from stirling.api import app
from stirling.api.dependencies import (
    get_execution_planning_agent,
    get_orchestrator_agent,
    get_pdf_edit_agent,
    get_user_spec_agent,
)
from stirling.api.plan_json import dump_json_with_secrets
from stirling.config import load_settings
from stirling.contracts import (
    AgentDraft,
    AgentDraftRequest,
    AgentDraftResponse,
    AgentExecutionRequest,
    AgentRevisionRequest,
    AgentRevisionResponse,
    AgentSpec,
    ConversationMessage,
    EditCannotDoResponse,
    EditPlanResponse,
    ExecutionContext,
    OrchestratorRequest,
    PdfEditRequest,
    ToolCallExecutionAction,
    ToolOperationStep,
)
from stirling.logging import Pretty
from stirling.models import OPERATIONS, ToolEndpoint
from stirling.models.tool_models import AddPasswordParams, CropParams, RemovePasswordParams
from stirling.services.runtime import AppRuntime

MASK = str(SecretStr("x"))

OPENING = "opening-Tr0ub4dor"
OWNER = "owner-c0rrect"
SOURCE = "source-h0rse"
RETAINED = "retained-b4ttery"
SECRETS = (OPENING, OWNER, SOURCE, RETAINED)

PROTECT = AddPasswordParams(
    password=SecretStr(OPENING), owner_password=SecretStr(OWNER), source_password=SecretStr(SOURCE)
)
UNLOCK = RemovePasswordParams(
    password=SecretStr(OPENING),
    owner_password=SecretStr(OWNER),
    source_password=SecretStr(SOURCE),
    retained_opening_password=SecretStr(RETAINED),
)
STEPS = [
    ToolOperationStep(tool=ToolEndpoint.REMOVE_PASSWORD, parameters=UNLOCK),
    ToolOperationStep(tool=ToolEndpoint.ADD_PASSWORD, parameters=PROTECT),
]
PLAN = EditPlanResponse(summary="Change the passwords.", steps=STEPS)
DRAFT = AgentDraft(name="Relock", description="Change the passwords.", objective="Relock files.", steps=[*STEPS])

PROTECT_WIRE = {"password": OPENING, "ownerPassword": OWNER, "sourcePassword": SOURCE}
UNLOCK_WIRE = PROTECT_WIRE | {"retainedOpeningPassword": RETAINED}


class PlanningAgent:
    async def handle(self, request: OrchestratorRequest | PdfEditRequest) -> EditPlanResponse:
        return PLAN


class DraftingAgent:
    async def draft(self, request: AgentDraftRequest) -> AgentDraftResponse:
        return AgentDraftResponse(draft=DRAFT)

    async def revise(self, request: AgentRevisionRequest) -> AgentRevisionResponse:
        return AgentRevisionResponse(draft=DRAFT)


class ExecutingAgent:
    async def next_action(self, request: AgentExecutionRequest) -> ToolCallExecutionAction:
        return ToolCallExecutionAction(tool=ToolEndpoint.REMOVE_PASSWORD, parameters=UNLOCK)


@pytest.fixture
def client() -> Iterator[TestClient]:
    overrides: dict[Callable[..., object], Callable[..., object]] = {
        load_settings: build_app_settings,
        get_orchestrator_agent: PlanningAgent,
        get_pdf_edit_agent: PlanningAgent,
        get_user_spec_agent: DraftingAgent,
        get_execution_planning_agent: ExecutingAgent,
    }
    previous = dict(app.dependency_overrides)
    app.dependency_overrides.update(overrides)
    yield TestClient(app)
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)


def _passwords(parameters: dict[str, object]) -> dict[str, object]:
    return {name: value for name, value in parameters.items() if "password" in name.lower()}


def _assert_real_passwords(steps: list[dict[str, dict[str, object]]]) -> None:
    unlock, protect = steps
    assert _passwords(unlock["parameters"]) == UNLOCK_WIRE
    assert _passwords(protect["parameters"]) == PROTECT_WIRE


def test_orchestrator_stream_carries_the_real_passwords(client: TestClient) -> None:
    response = client.post("/api/v1/orchestrator", json={"userMessage": "relock", "files": []})

    assert response.status_code == 200
    [result] = [json.loads(line) for line in response.text.splitlines()]
    _assert_real_passwords(result["response"]["steps"])


def test_pdf_edit_response_carries_the_real_passwords(client: TestClient) -> None:
    response = client.post("/api/v1/pdf/edit", json={"userMessage": "relock"})

    assert response.status_code == 200
    _assert_real_passwords(response.json()["steps"])


def test_agent_draft_response_carries_the_real_passwords(client: TestClient) -> None:
    response = client.post("/api/v1/agents/draft", json={"userMessage": "relock"})

    assert response.status_code == 200
    _assert_real_passwords(response.json()["draft"]["steps"])


def test_agent_revision_response_carries_the_real_passwords(client: TestClient) -> None:
    body = AgentRevisionRequest(user_message="relock", current_draft=DRAFT)
    response = client.post("/api/v1/agents/revise", json=body.model_dump(mode="json"))

    assert response.status_code == 200
    _assert_real_passwords(response.json()["draft"]["steps"])


def test_next_action_response_carries_the_real_passwords(client: TestClient) -> None:
    body = AgentExecutionRequest(
        agent_spec=AgentSpec(name="Relock", description="Change the passwords.", objective="Relock files."),
        current_step_index=0,
        execution_context=ExecutionContext(),
    )
    response = client.post("/api/v1/agents/next-action", json=body.model_dump(mode="json"))

    assert response.status_code == 200
    assert _passwords(response.json()["parameters"]) == UNLOCK_WIRE


def test_a_number_json_cannot_hold_becomes_null() -> None:
    crop = ToolOperationStep(tool=ToolEndpoint.CROP, parameters=CropParams(x=float("inf"), y=float("nan"), width=5.5))

    encoded = dump_json_with_secrets(EditPlanResponse(summary="Crop.", steps=[crop, *STEPS]))

    cropped, *rest = json.loads(encoded)["steps"]
    assert (cropped["parameters"]["x"], cropped["parameters"]["y"], cropped["parameters"]["width"]) == (None, None, 5.5)
    _assert_real_passwords(rest)


def _schema_names(node: object) -> set[str]:
    if isinstance(node, dict):
        ref = node.get("$ref")
        names = {ref.rsplit("/", 1)[-1]} if isinstance(ref, str) else set()
        return names.union(*(_schema_names(value) for value in node.values()))
    if isinstance(node, list):
        return set().union(*(_schema_names(value) for value in node))
    return set()


def _has_password(node: object) -> bool:
    if isinstance(node, dict):
        return node.get("format") == "password" or any(_has_password(value) for value in node.values())
    return isinstance(node, list) and any(_has_password(value) for value in node)


def test_no_other_route_returns_a_password() -> None:
    """A route FastAPI encodes itself masks its secrets, so one that returns a plan needs a test above."""
    spec = app.openapi()
    schemas = spec["components"]["schemas"]
    found: set[str] = set()
    for path, operations in spec["paths"].items():
        for operation in operations.values():
            seen: set[str] = set()
            pending = _schema_names(operation["responses"])
            while pending:
                name = pending.pop()
                seen.add(name)
                pending |= _schema_names(schemas[name]) - seen
            if any(_has_password(schemas[name]) for name in seen):
                found.add(path)

    assert found == {
        "/api/v1/pdf/edit",
        "/api/v1/agents/draft",
        "/api/v1/agents/revise",
        "/api/v1/agents/next-action",
    }


@pytest.mark.parametrize("render", [repr, str, Pretty, EditPlanResponse.model_dump_json, EditPlanResponse.model_dump])
def test_passwords_stay_masked_outside_the_response(render: Callable[[EditPlanResponse], object]) -> None:
    rendered = str(render(PLAN))

    assert MASK in rendered
    assert not [secret for secret in SECRETS if secret in rendered]


def _answering(text: str) -> tuple[FunctionModel, list[str]]:
    """A model that always gives one answer, and the prompts it was sent."""
    prompts: list[str] = []

    def answer(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompts.append(str(messages))
        return ModelResponse(parts=[TextPart(text)])

    return FunctionModel(answer), prompts


@pytest.mark.anyio
async def test_passwords_are_masked_in_the_parameter_prompt_and_debug_logs(
    runtime: AppRuntime, caplog: pytest.LogCaptureFixture
) -> None:
    selector = PdfEditParameterSelector(runtime)
    model, _ = _answering(json.dumps({"password": OPENING}))
    with caplog.at_level(logging.DEBUG, logger="stirling"), selector.agent.override(model=model):
        selected = await selector.select(
            PdfEditRequest(user_message="protect it"), [ToolEndpoint.ADD_PASSWORD], 0, generated_steps=STEPS
        )

    assert isinstance(selected, AddPasswordParams)
    assert selected.password == SecretStr(OPENING)
    assert MASK in caplog.text
    assert not [secret for secret in SECRETS if secret in caplog.text]


@pytest.mark.anyio
async def test_saved_agent_prompt_does_not_contain_the_passwords(runtime: AppRuntime) -> None:
    """The model writes the saved agent's name and description from this prompt."""
    agent = UserSpecAgent(runtime)
    model, prompts = _answering(json.dumps({"name": "n", "description": "d", "objective": "o"}))
    with agent.agent.override(model=model):
        await agent._run_draft_agent(AgentDraftRequest(user_message="relock"), PLAN)
        await agent._run_revision_agent(AgentRevisionRequest(user_message="relock", current_draft=DRAFT), PLAN)

    assert len(prompts) == 2
    assert not [secret for secret in SECRETS if secret in "".join(prompts)]


def _answering_in_turn(*passwords: str) -> tuple[FunctionModel, list[str]]:
    """A model that gives the next password each time it is asked, and the prompts it was sent."""
    prompts: list[str] = []
    answers = iter(passwords)

    def answer(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompts.append(str(messages))
        return ModelResponse(parts=[TextPart(json.dumps({"password": next(answers)}))])

    return FunctionModel(answer), prompts


@pytest.mark.anyio
@pytest.mark.parametrize("placeholder", [MASK, REDACTED_PASSWORD])
async def test_a_placeholder_is_sent_back_for_the_real_password(runtime: AppRuntime, placeholder: str) -> None:
    selector = PdfEditParameterSelector(runtime)
    model, prompts = _answering_in_turn(placeholder, OPENING)
    with selector.agent.override(model=model):
        selected = await selector.select(
            PdfEditRequest(user_message="relock it"), [ToolEndpoint.ADD_PASSWORD], 0, generated_steps=STEPS
        )

    assert isinstance(selected, AddPasswordParams)
    assert selected.password == SecretStr(OPENING)
    assert "not a real password" not in prompts[0]
    assert "not a real password" in prompts[1]


@pytest.mark.anyio
@pytest.mark.parametrize(
    "request_",
    [
        PdfEditRequest(user_message=f"unlock it, the password is {MASK}"),
        PdfEditRequest(
            user_message="yes, unlock it",
            conversation_history=[ConversationMessage(role="user", content=f"the password is {MASK}")],
        ),
    ],
)
async def test_a_password_that_really_is_the_mask_is_accepted(runtime: AppRuntime, request_: PdfEditRequest) -> None:
    selector = PdfEditParameterSelector(runtime)
    model, prompts = _answering_in_turn(MASK)
    with selector.agent.override(model=model):
        selected = await selector.select(request_, [ToolEndpoint.REMOVE_PASSWORD], 0, generated_steps=[])

    assert isinstance(selected, RemovePasswordParams)
    assert selected.password == SecretStr(MASK)
    assert len(prompts) == 1


@pytest.mark.anyio
async def test_replacing_a_password_that_is_the_mask_still_catches_a_copied_one(runtime: AppRuntime) -> None:
    """The user's own asterisks must not excuse copying what hides an earlier step's password."""
    selector = PdfEditParameterSelector(runtime)
    prompts: list[str] = []

    def copy_the_earlier_password(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompt = str(messages)
        prompts.append(prompt)
        [copied] = set(re.findall(r'"password":"([^"]*)"', prompt))
        return ModelResponse(parts=[TextPart(json.dumps({"password": copied if len(prompts) == 1 else OPENING}))])

    unlock = ToolOperationStep(
        tool=ToolEndpoint.REMOVE_PASSWORD, parameters=RemovePasswordParams(password=SecretStr(MASK))
    )
    with selector.agent.override(model=FunctionModel(copy_the_earlier_password)):
        selected = await selector.select(
            PdfEditRequest(user_message=f"the password is {MASK}, change it to {OPENING}"),
            [ToolEndpoint.REMOVE_PASSWORD, ToolEndpoint.ADD_PASSWORD],
            1,
            generated_steps=[unlock],
        )

    assert isinstance(selected, AddPasswordParams)
    assert selected.password == SecretStr(OPENING)


@pytest.mark.anyio
async def test_eleven_asterisks_from_the_user_are_not_ten(runtime: AppRuntime) -> None:
    selector = PdfEditParameterSelector(runtime)
    model, _ = _answering_in_turn(MASK, f"{MASK}*")
    with selector.agent.override(model=model):
        selected = await selector.select(
            PdfEditRequest(user_message=f"unlock it, the password is {MASK}*"),
            [ToolEndpoint.REMOVE_PASSWORD],
            0,
            generated_steps=[],
        )

    assert isinstance(selected, RemovePasswordParams)
    assert selected.password == SecretStr(f"{MASK}*")


@pytest.mark.anyio
async def test_a_mask_in_the_assistants_own_reply_is_not_the_users_password(runtime: AppRuntime) -> None:
    selector = PdfEditParameterSelector(runtime)
    model, _ = _answering_in_turn(MASK, OPENING)
    request = PdfEditRequest(
        user_message="relock it",
        conversation_history=[ConversationMessage(role="assistant", content=f"Locked with {MASK}")],
    )
    with selector.agent.override(model=model):
        selected = await selector.select(request, [ToolEndpoint.ADD_PASSWORD], 0, generated_steps=STEPS)

    assert isinstance(selected, AddPasswordParams)
    assert selected.password == SecretStr(OPENING)


class RelockPlanner(PdfEditAgent):
    async def _select_plan(self, *args: object, **kwargs: object) -> PdfEditPlanSelection:
        return PdfEditPlanSelection(rationale="r", summary="s", operations=[ToolEndpoint.ADD_PASSWORD])


@pytest.mark.anyio
async def test_a_mask_copied_twice_gives_no_plan(runtime: AppRuntime) -> None:
    agent = RelockPlanner(runtime)
    selector = PdfEditParameterSelector(runtime)
    agent.parameter_selector = selector
    model, _ = _answering_in_turn(MASK, MASK)
    with selector.agent.override(model=model):
        response = await agent.handle(
            PdfEditRequest(user_message="relock it", enabled_endpoints=[ToolEndpoint.ADD_PASSWORD])
        )

    assert isinstance(response, EditCannotDoResponse)


def test_every_generated_secret_is_exercised() -> None:
    secret_fields = {
        (operation, name)
        for operation, model in OPERATIONS.items()
        for name, field in model.model_fields.items()
        if "SecretStr" in str(field.annotation)
    }

    assert secret_fields == {
        (step.tool, name) for step in STEPS for name, value in step.parameters if isinstance(value, SecretStr)
    }
