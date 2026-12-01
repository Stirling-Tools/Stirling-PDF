from __future__ import annotations

import pytest
from pydantic_ai.models import ModelRequestParameters
from pydantic_ai.models.anthropic import AnthropicModel, AnthropicModelSettings
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.settings import ModelSettings

from stirling.config.settings import AppSettings
from stirling.services.runtime import (
    AppRuntime,
    ConcurrencyLimitedModel,
    _build_model,
    build_runtime,
    validate_structured_output_support,
)


def test_haiku_5_5_passes_structured_output_validation() -> None:
    model = _build_model("anthropic:claude-haiku-5-5")

    validate_structured_output_support(model, "anthropic:claude-haiku-5-5")


def test_haiku_5_5_drops_temperature_before_the_request() -> None:
    model = _build_model("anthropic:claude-haiku-5-5")
    settings: ModelSettings = {"max_tokens": 64, "temperature": 0.1}

    prepared, _ = model.prepare_request(settings, ModelRequestParameters())

    assert prepared is not None
    assert "temperature" not in prepared
    assert prepared.get("max_tokens") == 64


def test_openai_model_strings_use_chat_completions(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")

    assert isinstance(_build_model("openai:gpt-4o"), OpenAIChatModel)


@pytest.mark.parametrize(
    ("model_name", "sent"),
    [
        ("claude-haiku-5-5", {"type": "disabled"}),
        ("claude-sonnet-5-5", {"type": "between_tools"}),
        ("claude-opus-5-5", {"type": "adaptive"}),
    ],
)
def test_planner_turns_thinking_off_in_the_form_each_claude_model_accepts(
    app_settings: AppSettings, model_name: str, sent: dict[str, str]
) -> None:
    runtime = build_runtime(app_settings.model_copy(update={"smart_model_name": f"anthropic:{model_name}"}))
    limited = runtime.smart_model
    assert isinstance(limited, ConcurrencyLimitedModel)
    model = limited.wrapped
    assert isinstance(model, AnthropicModel)

    planner_settings = runtime.smart_model_settings_without_thinking
    prepared, parameters = model.prepare_request(planner_settings, ModelRequestParameters())
    assert prepared is not None
    settings: AnthropicModelSettings = {**prepared}

    assert model._translate_thinking(settings, parameters) == sent
    assert settings.get("max_tokens") == runtime.smart_model_settings.get("max_tokens")


def test_fast_tier_turns_thinking_off_on_claude_and_keeps_its_token_cap(app_settings: AppSettings) -> None:
    runtime = build_runtime(app_settings.model_copy(update={"fast_model_name": "anthropic:claude-haiku-5-5"}))

    assert runtime.fast_model_settings.get("thinking") is False
    assert runtime.fast_model_settings.get("max_tokens") == app_settings.fast_model_max_tokens


def test_other_providers_keep_their_reasoning_on_both_tiers(runtime: AppRuntime) -> None:
    assert runtime.smart_model_settings_without_thinking == runtime.smart_model_settings
    assert "thinking" not in runtime.fast_model_settings
