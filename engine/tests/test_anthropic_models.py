from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

import httpx2
import pytest
from pydantic_ai import Agent
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.anthropic import AnthropicProvider
from pydantic_ai.providers.openai import OpenAIProvider

from stirling.agents.pdf_edit import PdfEditParameterSelector
from stirling.config.settings import AppSettings
from stirling.services.runtime import (
    AppRuntime,
    _build_model,
    build_runtime,
    validate_structured_output_support,
)


def test_haiku_5_5_passes_structured_output_validation() -> None:
    model = _build_model("anthropic:claude-haiku-5-5")

    validate_structured_output_support(model, "anthropic:claude-haiku-5-5")


def test_openai_model_strings_use_chat_completions(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")

    assert isinstance(_build_model("openai:gpt-4o"), OpenAIChatModel)


def _anthropic_model(model_name: str, client: httpx2.AsyncClient) -> AnthropicModel:
    return AnthropicModel(
        model_name, provider=AnthropicProvider(api_key="test", base_url="https://model.test", http_client=client)
    )


@dataclass
class _RecordingAnthropicApi:
    sent: list[dict[str, Any]] = field(default_factory=list)

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.sent.append(json.loads(request.content))
        return httpx2.Response(
            200,
            json={
                "id": "msg_test",
                "type": "message",
                "role": "assistant",
                "model": "claude-test",
                "content": [{"type": "text", "text": "ok"}],
                "stop_reason": "end_turn",
                "stop_sequence": None,
                "usage": {"input_tokens": 1, "output_tokens": 1},
            },
        )


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("model_name", "sent_thinking"),
    [
        ("claude-haiku-5-5", {"type": "disabled"}),
        ("claude-sonnet-5-5", {"type": "between_tools"}),
        ("claude-opus-5-5", {"type": "adaptive"}),
        ("claude-haiku-4-5", None),
    ],
)
async def test_planner_and_fast_tier_turn_thinking_off_in_the_form_each_claude_model_accepts(
    app_settings: AppSettings, model_name: str, sent_thinking: dict[str, str] | None
) -> None:
    api = _RecordingAnthropicApi()
    async with httpx2.AsyncClient(transport=httpx2.MockTransport(api)) as client:
        model = _anthropic_model(model_name, client)
        runtime = build_runtime(app_settings, fast_model=model, smart_model=model)

        await Agent(runtime.smart_model, model_settings=PdfEditParameterSelector(runtime).agent.model_settings).run(
            "hi"
        )
        await Agent(runtime.fast_model, model_settings=runtime.fast_model_settings).run("hi")

    planner, fast = api.sent
    assert planner.get("thinking") == fast.get("thinking") == sent_thinking
    assert planner["max_tokens"] == app_settings.smart_model_max_tokens
    assert fast["max_tokens"] == app_settings.fast_model_max_tokens


def test_thinking_is_off_on_the_fast_tier_and_planner_and_left_to_the_model_on_the_smart_tier(
    runtime: AppRuntime,
) -> None:
    assert runtime.fast_model_settings["thinking"] is False
    assert PdfEditParameterSelector(runtime).agent.model_settings == {**runtime.smart_model_settings, "thinking": False}
    assert "thinking" not in runtime.smart_model_settings


@dataclass
class _RecordingOpenAiCompatibleServer:
    sent: list[dict[str, Any]] = field(default_factory=list)

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.sent.append(json.loads(request.content))
        return httpx2.Response(
            200,
            json={
                "id": "chatcmpl-test",
                "object": "chat.completion",
                "created": 0,
                "model": "llama-3.3-70b",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            },
        )


@pytest.mark.anyio
async def test_a_self_hosted_model_gets_the_fast_tier_request_it_got_before(app_settings: AppSettings) -> None:
    server = _RecordingOpenAiCompatibleServer()
    async with httpx2.AsyncClient(transport=httpx2.MockTransport(server)) as client:
        model = OpenAIChatModel(
            "llama-3.3-70b",
            provider=OpenAIProvider(base_url="https://llm.internal/v1", api_key="test", http_client=client),
        )
        runtime = build_runtime(app_settings, fast_model=model, smart_model=model)

        await Agent(runtime.fast_model, model_settings={**runtime.fast_model_settings, "temperature": 0.0}).run("hi")

    (request,) = server.sent
    assert request["temperature"] == 0.0
    assert "reasoning_effort" not in request
