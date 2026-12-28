"""Picks how a model returns structured answers, so agents work with any provider."""

from __future__ import annotations

from collections.abc import Sequence

from pydantic_ai.models import Model
from pydantic_ai.output import NativeOutput, ToolOutput

# Ollama and custom endpoints accept a json schema but then block tool calls, so agents with tools avoid it.
_TOOL_OUTPUT_PROVIDERS = frozenset({"ollama", "custom"})
# Others, such as Groq and Gemini, refuse a json schema in a request that also has tools.
_SCHEMA_WITH_TOOLS_PROVIDERS = frozenset(
    {"anthropic", "anthropic-vertex", "anthropic-foundry", "bedrock", "openai", "azure"}
)


def uses_tool_output(chat_provider: str) -> bool:
    return chat_provider in _TOOL_OUTPUT_PROVIDERS


def structured_output[T](
    output_types: Sequence[type[T]], *, model: Model, chat_provider: str = ""
) -> NativeOutput[T] | list[ToolOutput[T]]:
    """Json schema where the model supports it, else a tool call. Pass chat_provider if the agent has tools."""
    tools_block_schema = bool(chat_provider) and chat_provider not in _SCHEMA_WITH_TOOLS_PROVIDERS
    if tools_block_schema or not model.profile.get("supports_json_schema_output", False):
        return [ToolOutput(t) for t in output_types]
    return NativeOutput(list(output_types))


def output_retries(chat_provider: str, *, native: int = 1, tool: int = 6) -> int:
    """Local models delivering via ToolOutput need more output-validation retries."""
    return tool if uses_tool_output(chat_provider) else native
