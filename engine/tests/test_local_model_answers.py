"""Local models behind Ollama and custom endpoints, which ignore ``tool_choice="required"``."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from dataclasses import replace
from unittest.mock import AsyncMock, patch

import httpx2
import pytest
from pydantic_ai import Agent
from pydantic_ai.exceptions import ModelHTTPError, UnexpectedModelBehavior
from pydantic_ai.messages import (
    ModelMessage,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.output import NativeOutput, ToolOutput

from stirling.agents import PdfQuestionAgent
from stirling.agents.contradiction import ContradictionDetector, ContradictionIntentClassifier
from stirling.agents.document_classifier import DocumentClassifierAgent
from stirling.agents.ledger import MathAuditorAgent
from stirling.agents.ledger.agent import FigureExtractionResult
from stirling.agents.math_presentation import MathIntentClassifier
from stirling.agents.orchestrator import OrchestratorAgent
from stirling.agents.pdf_comment import PdfCommentAgent
from stirling.agents.pdf_create import PdfCreateAgent
from stirling.agents.pdf_questions import answer_model_settings
from stirling.agents.pdf_review import PdfReviewAgent
from stirling.agents.user_spec import UserSpecAgent
from stirling.contracts import (
    AiFile,
    ConversationMessage,
    OrchestratorRequest,
    PdfQuestionAnswerResponse,
    PdfQuestionRequest,
)
from stirling.contracts.ledger import Requisition
from stirling.contracts.pdf_comments import PdfCommentRequest, TextChunk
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


@pytest.mark.parametrize("provider", ["ollama", "custom"])
@pytest.mark.parametrize(
    "owner",
    [
        MathIntentClassifier,
        ContradictionIntentClassifier,
        ContradictionDetector,
        MathAuditorAgent,
        PdfCommentAgent,
        PdfReviewAgent,
        PdfCreateAgent,
        DocumentClassifierAgent,
        UserSpecAgent,
    ],
)
def test_agents_without_tools_ask_local_models_for_json(
    runtime: AppRuntime, owner: Callable[[AppRuntime], object], provider: str
) -> None:
    built = owner(_runtime_with(runtime, FunctionModel(lambda messages, info: ModelResponse(parts=[])), provider))
    outputs = [agent.output_type for agent in vars(built).values() if isinstance(agent, Agent)]
    assert outputs
    exempt = (str, FigureExtractionResult)
    assert [output for output in outputs if output not in exempt and not isinstance(output, NativeOutput)] == []


@pytest.mark.anyio
async def test_comment_agent_recovers_from_an_empty_reply(runtime: AppRuntime) -> None:
    comments = {"comments": [{"chunkIndex": 0, "commentText": "Unclear."}], "rationale": "One issue."}
    replies = iter(["", "", json.dumps(comments)])

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        assert info.output_tools == []
        return ModelResponse(parts=[TextPart(next(replies))])

    model = FunctionModel(respond, profile={"supports_json_schema_output": True})
    chunk = TextChunk(id="c0", page=0, x=0, y=0, width=1, height=1, text="It might be done soon.")
    response = await PdfCommentAgent(_runtime_with(runtime, model)).generate(
        PdfCommentRequest(session_id="s", user_message="Flag unclear wording", chunks=[chunk])
    )

    assert [(c.chunk_id, c.comment_text) for c in response.comments] == [("c0", "Unclear.")]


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


@pytest.mark.anyio
async def test_local_models_are_shown_the_schema() -> None:
    """The endpoint only constrains the reply with it, so field descriptions have to be in the prompt."""
    sent: list[dict[str, list[dict[str, str]]]] = []

    async def capture(self: httpx2.AsyncHTTPTransport, request: httpx2.Request) -> httpx2.Response:
        sent.append(json.loads(request.content))
        return httpx2.Response(400, json={"error": {"message": "stop"}}, request=request)

    model = _build_model("any-model", provider="ollama", base_url="http://localhost:1/v1")
    with patch.object(httpx2.AsyncHTTPTransport, "handle_async_request", capture), pytest.raises(ModelHTTPError):
        await Agent(model, output_type=NativeOutput(Requisition)).run("Which pages?")

    assert "0-indexed page numbers" in "".join(message["content"] for message in sent[0]["messages"])


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("provider", "thinking", "sent_effort"),
    [("ollama", False, "none"), ("ollama", True, None), ("custom", False, None)],
)
async def test_only_ollamas_fast_tier_is_told_not_to_think(
    runtime: AppRuntime, provider: str, thinking: bool, sent_effort: str | None
) -> None:
    sent: list[dict[str, object]] = []

    def respond(request: httpx2.Request) -> httpx2.Response:
        sent.append(json.loads(request.content))
        return httpx2.Response(
            200,
            json={
                "id": "chatcmpl-test",
                "object": "chat.completion",
                "created": 1,
                "model": "any-model",
                "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": "ok"}}],
            },
        )

    settings = runtime.settings.model_copy(update={"chat_provider": provider, "model_thinking": thinking})
    runtime = replace(runtime, settings=settings)
    client = httpx2.AsyncClient(transport=httpx2.MockTransport(respond))
    with patch("stirling.services.runtime._openai_compat_http_client", return_value=client):
        model = _build_model("any-model", provider=provider, base_url="http://ollama.test/v1")
    async with client:
        await Agent(model, model_settings=runtime.fast_model_settings).run("hi")
        await Agent(model, model_settings=runtime.smart_model_settings).run("hi")
        await Agent(model, model_settings=answer_model_settings(runtime)).run("hi")

    assert [body.get("reasoning_effort") for body in sent] == [sent_effort, None, None]


@pytest.mark.anyio
async def test_router_sees_the_request_last_and_no_assistant_replies(runtime: AppRuntime) -> None:
    prompts: list[str] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        prompts.extend(str(part.content) for part in messages[-1].parts if isinstance(part, UserPromptPart))
        return ModelResponse(parts=[TextPart(json.dumps({"capability": "unsupported", "message": "no"}))])

    request = OrchestratorRequest(
        user_message="Comment on calculation errors",
        files=[AiFile(id=FileId("f1"), name="a.pdf")],
        conversation_history=[
            ConversationMessage(role="user", content="Rotate the pages"),
            ConversationMessage(role="assistant", content="Rotated using ROTATE_PDF"),
        ],
    )

    await OrchestratorAgent(_runtime_with(runtime, FunctionModel(respond))).handle(request)

    assert "Rotate the pages" in prompts[0]
    assert "ROTATE_PDF" not in prompts[0]
    assert prompts[0].rindex("Comment on calculation errors") > prompts[0].index("Files: a.pdf")
