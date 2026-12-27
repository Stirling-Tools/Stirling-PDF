"""Picks how a model returns structured answers, so agents work with any provider."""

from __future__ import annotations

from collections.abc import Sequence

from pydantic_ai.models import Model
from pydantic_ai.output import NativeOutput, ToolOutput

# Ollama and custom endpoints accept a json schema but then block tool calls, so agents with tools avoid it.
_TOOL_OUTPUT_PROVIDERS = frozenset({"ollama", "custom"})


def uses_tool_output(chat_provider: str) -> bool:
    return chat_provider in _TOOL_OUTPUT_PROVIDERS


def structured_output[T](
    output_types: Sequence[type[T]], *, model: Model, chat_provider: str = ""
) -> NativeOutput[T] | list[ToolOutput[T]]:
    """Json schema where the model supports it, else a tool call. Pass chat_provider if the agent has tools."""
    if uses_tool_output(chat_provider) or not model.profile.get("supports_json_schema_output", False):
        return [ToolOutput(t) for t in output_types]
    return NativeOutput(list(output_types))


def output_retries(chat_provider: str, *, native: int = 1, tool: int = 6) -> int:
    """Local models delivering via ToolOutput need more output-validation retries."""
    return tool if uses_tool_output(chat_provider) else native
