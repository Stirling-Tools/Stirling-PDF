"""Local models behind Ollama and custom endpoints, which ignore ``tool_choice="required"``."""

from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import replace
from unittest.mock import AsyncMock, patch

import httpx2
import pytest
from pydantic_ai import Agent
from pydantic_ai.exceptions import UnexpectedModelBehavior
from pydantic_ai.messages import (
    ModelMessage,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.output import ToolOutput

from stirling.agents import PdfQuestionAgent
from stirling.agents.math_presentation import MathIntentClassifier
from stirling.contracts import AiFile, PdfQuestionAnswerResponse, PdfQuestionRequest
from stirling.documents import DocumentService
from stirling.models import ApiModel, FileId, UserId
from stirling.services import current_user_id
from stirling.services.runtime import AppRuntime, _build_model

ANSWER = "The invoice total is 120.00."
REQUEST = PdfQuestionRequest(question="What is the total?", files=[AiFile(id=FileId("f"), name="invoice.pdf")])


@pytest.fixture(autouse=True)
def _set_user_context() -> Iterator[None]:
    token = current_user_id.set(UserId("test-user"))
    try:
        yield
    finally:
        current_user_id.reset(token)


def _runtime_with(runtime: AppRuntime, model: FunctionModel, provider: str = "ollama") -> AppRuntime:
    settings = runtime.settings.model_copy(update={"chat_provider": provider})
    return replace(runtime, settings=settings, smart_model=model, fast_model=model)


def _has_tool_return(messages: list[ModelMessage]) -> bool:
    return any(isinstance(part, ToolReturnPart) for message in messages for part in message.parts)


@pytest.mark.anyio
@pytest.mark.parametrize("provider", ["ollama", "custom"])
async def test_plain_text_after_retrieval_is_the_answer(runtime: AppRuntime, provider: str) -> None:
    calls = 0

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        nonlocal calls
        calls += 1
        if _has_tool_return(messages):
            return ModelResponse(parts=[TextPart(ANSWER)])
        return ModelResponse(parts=[ToolCallPart("search_knowledge", {"query": "total"})])

    agent = PdfQuestionAgent(_runtime_with(runtime, FunctionModel(respond), provider))
    with (
        patch.object(DocumentService, "has_collection", AsyncMock(return_value=True)),
        patch.object(DocumentService, "search", AsyncMock(return_value=[])),
    ):
        response = await agent.handle(REQUEST)

    assert response == PdfQuestionAnswerResponse(answer=ANSWER)
    assert calls == 2


@pytest.mark.anyio
async def test_plain_text_without_retrieval_is_rejected(runtime: AppRuntime) -> None:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[TextPart(ANSWER)])

    agent = PdfQuestionAgent(_runtime_with(runtime, FunctionModel(respond)))
    with (
        patch.object(DocumentService, "has_collection", AsyncMock(return_value=True)),
        pytest.raises(UnexpectedModelBehavior),
    ):
        await agent.handle(REQUEST)


@pytest.mark.anyio
async def test_plain_text_after_a_rejected_answer_call_is_rejected(runtime: AppRuntime) -> None:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if _has_tool_return(messages):
            return ModelResponse(parts=[TextPart(ANSWER)])
        return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, {"evidence": "not a list"})])

    agent = PdfQuestionAgent(_runtime_with(runtime, FunctionModel(respond)))
    with (
        patch.object(DocumentService, "has_collection", AsyncMock(return_value=True)),
        pytest.raises(UnexpectedModelBehavior),
    ):
        await agent.handle(REQUEST)


@pytest.mark.anyio
async def test_math_classifier_reads_its_decision_from_json_text(runtime: AppRuntime) -> None:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        assert not info.output_tools
        return ModelResponse(parts=[TextPart('{"isMath": true}')])

    model = FunctionModel(respond, profile={"supports_json_schema_output": True})
    assert await MathIntentClassifier(_runtime_with(runtime, model)).classify("Check the totals")


class _Answer(ApiModel):
    answer: str


@pytest.mark.anyio
@pytest.mark.parametrize("provider", ["ollama", "custom"])
async def test_output_retry_is_sent_as_a_user_message(provider: str) -> None:
    last_roles: list[str] = []

    def respond(request: httpx2.Request) -> httpx2.Response:
        last_roles.append(json.loads(request.content)["messages"][-1]["role"])
        message = {"role": "assistant", "content": ANSWER}
        return httpx2.Response(
            200,
            json={
                "id": "x",
                "object": "chat.completion",
                "created": 1,
                "model": "qwen3:8b",
                "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
            },
        )

    client = httpx2.AsyncClient(transport=httpx2.MockTransport(respond))
    with patch("stirling.services.runtime._openai_compat_http_client", return_value=client):
        model = _build_model("qwen3:8b", provider=provider, base_url="http://ollama.test/v1")
    agent = Agent(model, output_type=ToolOutput(_Answer), retries=1)

    with pytest.raises(UnexpectedModelBehavior):
        await agent.run("What is the total?")

    assert last_roles == ["user", "user"]
