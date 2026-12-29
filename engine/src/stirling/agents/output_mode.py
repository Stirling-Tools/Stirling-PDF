"""Provider-aware output for Ollama and custom endpoints, which ignore ``tool_choice="required"``.

An agent with its own tools has to use :func:`structured_output`: a json schema blocks tool calls there.
An agent without tools uses :func:`toolless_output`: a lone output tool is answered in plain text or not at all.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from pydantic_ai.output import NativeOutput, ToolOutput

# Providers whose OpenAI-compatible endpoint needs tool-delivered structured output.
_TOOL_OUTPUT_PROVIDERS = frozenset({"ollama", "custom"})


def uses_tool_output(chat_provider: str) -> bool:
    return chat_provider in _TOOL_OUTPUT_PROVIDERS


def structured_output(output_types: Sequence[Any], *, chat_provider: str) -> Any:
    """Pick a structured-output spec compatible with the active chat provider."""
    types = list(output_types)
    if uses_tool_output(chat_provider):
        return [ToolOutput(t) for t in types]
    return NativeOutput(types)


def toolless_output[T](output_type: type[T], *, chat_provider: str) -> type[T] | NativeOutput[T]:
    """Output spec for an agent that has no function tools."""
    return NativeOutput(output_type) if uses_tool_output(chat_provider) else output_type


def output_retries(chat_provider: str, *, native: int = 1, tool: int = 6) -> int:
    """Local models need more output-validation retries."""
    return tool if uses_tool_output(chat_provider) else native
