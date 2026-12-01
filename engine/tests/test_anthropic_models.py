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

from stirling.config.settings import AppSettings
from stirling.services.runtime import (
    AppRuntime,
    _build_model,
    build_runtime,
    validate_structured_output_support,
    with_temperature,
)


def test_haiku_5_5_passes_structured_output_validation() -> None:
    model = _build_model("anthropic:claude-haiku-5-5")

    validate_structured_output_support(model, "anthropic:claude-haiku-5-5")


def test_openai_model_strings_use_chat_completions(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")

    assert isinstance(_build_model("openai:gpt-4o"), OpenAIChatModel)


def test_temperature_is_left_out_on_claude_and_kept_elsewhere(runtime: AppRuntime) -> None:
    claude = _build_model("anthropic:claude-haiku-4-5")

    assert with_temperature(claude, {"max_tokens": 64}, 0.0) == {"max_tokens": 64}
    assert with_temperature(runtime.fast_model, {"max_tokens": 64}, 0.0) == {"max_tokens": 64, "temperature": 0.0}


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

        await Agent(runtime.smart_model, model_settings=runtime.smart_model_settings_without_thinking).run("hi")
        await Agent(runtime.fast_model, model_settings=runtime.fast_model_settings).run("hi")

    planner, fast = api.sent
    assert planner.get("thinking") == fast.get("thinking") == sent_thinking
    assert planner["max_tokens"] == app_settings.smart_model_max_tokens
    assert fast["max_tokens"] == app_settings.fast_model_max_tokens


def test_other_providers_keep_their_reasoning_on_both_tiers(runtime: AppRuntime) -> None:
    assert runtime.smart_model_settings_without_thinking == runtime.smart_model_settings
    assert "thinking" not in runtime.fast_model_settings
