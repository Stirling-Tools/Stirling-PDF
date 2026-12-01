from __future__ import annotations

import pytest
from pydantic_ai.models import ModelRequestParameters
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.settings import ModelSettings

from stirling.services.runtime import AppRuntime, _build_model, validate_structured_output_support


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


def test_planner_settings_turn_thinking_off_and_keep_the_token_cap(runtime: AppRuntime) -> None:
    settings = runtime.smart_model_settings_without_thinking

    assert settings.get("anthropic_thinking") == {"type": "disabled"}
    assert settings.get("max_tokens") == runtime.smart_model_settings.get("max_tokens")
