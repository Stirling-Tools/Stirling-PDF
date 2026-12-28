from __future__ import annotations

import json
from typing import Any

import httpx2
import pytest
from pydantic import BaseModel
from pydantic_ai import Agent
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.output import NativeOutput
from pydantic_ai.providers.deepseek import DeepSeekProvider

from stirling.agents.output_mode import structured_output
from stirling.config.settings import AppSettings
from stirling.services.runtime import _build_model, validate_structured_output_support

_ENVIRONMENT = {
    "AWS_ACCESS_KEY_ID": "key",
    "AWS_DEFAULT_REGION": "eu-central-1",
    "AWS_SECRET_ACCESS_KEY": "key",
    "AZURE_OPENAI_API_KEY": "key",
    "AZURE_OPENAI_ENDPOINT": "https://example.openai.azure.com",
    "DEEPSEEK_API_KEY": "key",
    "GOOGLE_API_KEY": "key",
    "GROQ_API_KEY": "key",
    "MISTRAL_API_KEY": "key",
    "OLLAMA_BASE_URL": "http://ollama.test:11434/v1",
    "OPENAI_API_KEY": "key",
    "OPENAI_API_VERSION": "2025-01-01",
    "OPENROUTER_API_KEY": "key",
}


@pytest.fixture
def credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in _ENVIRONMENT.items():
        monkeypatch.setenv(name, value)


@pytest.mark.usefixtures("credentials")
@pytest.mark.parametrize(
    "model_name",
    [
        "azure:gpt-5",
        "bedrock:eu.anthropic.claude-haiku-5-5",
        "deepseek:deepseek-chat",
        "google:gemini-3-flash",
        "groq:openai/gpt-oss-120b",
        "mistral:mistral-large-latest",
        "ollama:qwen3:8b",
        "openai:gpt-5",
        "openrouter:mistralai/mistral-large",
    ],
)
def test_the_engine_accepts_any_provider(model_name: str) -> None:
    validate_structured_output_support(_build_model(model_name), model_name)


@pytest.mark.usefixtures("credentials")
def test_ollama_from_the_environment_uses_its_own_server() -> None:
    model = _build_model("ollama:qwen3:8b")

    assert model.model_name == "qwen3:8b"
    assert model.base_url == "http://ollama.test:11434/v1/"


@pytest.mark.parametrize("url", [None, "", " "])
def test_ollama_without_an_address_says_what_is_missing(monkeypatch: pytest.MonkeyPatch, url: str | None) -> None:
    # Without this check the prompts would go to the OpenAI address
    monkeypatch.setenv("OPENAI_BASE_URL", "https://openai.test/v1")
    monkeypatch.delenv("OLLAMA_BASE_URL", raising=False)
    if url is not None:
        monkeypatch.setenv("OLLAMA_BASE_URL", url)

    with pytest.raises(ValueError, match="OLLAMA_BASE_URL"):
        _build_model("ollama:qwen3:8b")


def test_the_provider_comes_from_the_model_name_until_one_is_pushed(app_settings: AppSettings) -> None:
    assert app_settings.provider_of("ollama:qwen3:8b") == "ollama"

    pushed = app_settings.model_copy(update={"chat_provider": "custom"})
    assert pushed.provider_of("llama3.1:8b") == "custom"


class _Answer(BaseModel):
    text: str


@pytest.mark.usefixtures("credentials")
def test_json_schema_is_used_where_the_model_supports_it() -> None:
    model = _build_model("openai:gpt-5")

    assert isinstance(structured_output([_Answer], model=model), NativeOutput)
    assert not isinstance(structured_output([_Answer], model=model, chat_provider="custom"), NativeOutput)


@pytest.mark.usefixtures("credentials")
@pytest.mark.parametrize(
    ("model_name", "native"),
    [
        ("anthropic:claude-haiku-5-5", True),
        ("bedrock:eu.anthropic.claude-haiku-5-5", True),
        ("openai:gpt-6.1-sol", True),
        ("google:gemini-2.5-flash", False),
        ("groq:openai/gpt-oss-120b", False),
    ],
)
def test_an_agent_with_tools_uses_json_schema_only_where_both_are_allowed(
    monkeypatch: pytest.MonkeyPatch, app_settings: AppSettings, model_name: str, native: bool
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "key")
    output = structured_output(
        [_Answer], model=_build_model(model_name), chat_provider=app_settings.provider_of(model_name)
    )

    assert isinstance(output, NativeOutput) is native


@pytest.mark.anyio
async def test_a_model_without_json_schema_answers_through_a_tool() -> None:
    sent: list[dict[str, Any]] = []

    def reply(request: httpx2.Request) -> httpx2.Response:
        body = json.loads(request.content)
        sent.append(body)
        call = {"name": body["tools"][0]["function"]["name"], "arguments": json.dumps({"text": "hello"})}
        message = {"role": "assistant", "tool_calls": [{"id": "1", "type": "function", "function": call}]}
        choice = {"index": 0, "finish_reason": "tool_calls", "message": message}
        return httpx2.Response(
            200, json={"id": "1", "object": "chat.completion", "created": 1, "model": "m", "choices": [choice]}
        )

    async with httpx2.AsyncClient(transport=httpx2.MockTransport(reply)) as client:
        model = OpenAIChatModel("deepseek-chat", provider=DeepSeekProvider(api_key="key", http_client=client))
        result = await Agent(model, output_type=structured_output([_Answer], model=model)).run("hi")

    assert result.output == _Answer(text="hello")
    assert "response_format" not in sent[0]
