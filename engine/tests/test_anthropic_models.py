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

from stirling.agents.pdf_questions import answer_model_settings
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


class _FakeGoogleCredentials:
    token = "google-token"
    expired = False

    def refresh(self, request: object) -> None:
        return None


def _google_login(scopes: list[str]) -> tuple[_FakeGoogleCredentials, None]:
    return _FakeGoogleCredentials(), None


@pytest.mark.anyio
async def test_claude_on_google_stays_on_the_eu_endpoint(
    app_settings: AppSettings, monkeypatch: pytest.MonkeyPatch
) -> None:
    urls: list[str] = []
    tokens: list[str | None] = []
    api = _RecordingAnthropicApi()

    def record(request: httpx2.Request) -> httpx2.Response:
        urls.append(str(request.url))
        tokens.append(request.headers.get("authorization"))
        return api(request)

    monkeypatch.setenv("CLOUD_ML_REGION", "eu")
    monkeypatch.setenv("ANTHROPIC_VERTEX_PROJECT_ID", "my-project")
    monkeypatch.setattr("google.auth.default", _google_login)
    async with httpx2.AsyncClient(transport=httpx2.MockTransport(record)) as client:
        monkeypatch.setattr("stirling.services.runtime._build_anthropic_http_client", lambda: client)
        model = _build_model("anthropic-vertex:claude-haiku-5-5")
        runtime = build_runtime(app_settings, fast_model=model, smart_model=model)

        await Agent(runtime.smart_model, model_settings=runtime.smart_model_settings).run("hi")

    assert urls == [
        "https://aiplatform.eu.rep.googleapis.com/v1/projects/my-project/locations/eu"
        "/publishers/anthropic/models/claude-haiku-5-5:rawPredict"
    ]
    assert tokens == ["Bearer google-token"]
    assert api.sent[0]["thinking"] == {"type": "disabled"}


def test_claude_on_azure_uses_its_resource(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANTHROPIC_FOUNDRY_RESOURCE", "my-resource")
    monkeypatch.setenv("ANTHROPIC_FOUNDRY_API_KEY", "key")

    model = _build_model("anthropic-foundry:claude-haiku-5-5")

    assert isinstance(model, AnthropicModel)
    assert httpx2.URL(str(model.client.base_url)).host == "my-resource.services.ai.azure.com"


def test_claude_on_google_needs_a_region(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CLOUD_ML_REGION", raising=False)

    with pytest.raises(ValueError, match="CLOUD_ML_REGION"):
        _build_model("anthropic-vertex:claude-haiku-5-5")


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
async def test_thinking_off_per_claude_model(
    app_settings: AppSettings, model_name: str, sent_thinking: dict[str, str] | None
) -> None:
    api = _RecordingAnthropicApi()
    async with httpx2.AsyncClient(transport=httpx2.MockTransport(api)) as client:
        model = _anthropic_model(model_name, client)
        runtime = build_runtime(app_settings, fast_model=model, smart_model=model)

        await Agent(runtime.smart_model, model_settings=runtime.smart_model_settings).run("hi")
        await Agent(runtime.fast_model, model_settings=runtime.fast_model_settings).run("hi")

    smart, fast = api.sent
    assert smart.get("thinking") == fast.get("thinking") == sent_thinking
    assert smart["max_tokens"] == app_settings.smart_model_max_tokens
    assert fast["max_tokens"] == app_settings.fast_model_max_tokens


def test_thinking_is_off_when_unset(runtime: AppRuntime) -> None:
    assert runtime.settings.model_thinking is False
    assert runtime.fast_model_settings["thinking"] is False
    assert runtime.smart_model_settings["thinking"] is False


def test_document_questions_always_think(runtime: AppRuntime) -> None:
    assert runtime.settings.model_thinking is False
    assert answer_model_settings(runtime) == {**runtime.smart_model_settings, "thinking": True}


def test_thinking_env_var_turns_it_on_for_both_tiers(
    app_settings: AppSettings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("STIRLING_MODEL_THINKING", "true")
    assert AppSettings().model_thinking is True

    runtime = build_runtime(app_settings.model_copy(update={"model_thinking": True}))

    assert runtime.fast_model_settings["thinking"] is True
    assert runtime.smart_model_settings["thinking"] is True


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
async def test_self_hosted_request_unchanged(app_settings: AppSettings) -> None:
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
