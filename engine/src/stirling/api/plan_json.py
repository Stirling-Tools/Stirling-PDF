"""JSON for responses whose plan the caller will run.

Pydantic masks secrets in every JSON dump, FastAPI's own included, which is what prompts and
logs need. A plan only works with the real values, so routes that return one encode it here.
"""

from __future__ import annotations

from fastapi import Response
from pydantic import SecretStr
from pydantic_core import to_json

from stirling.models import ApiModel


def dump_json_with_secrets(content: object) -> bytes:
    """Encode ``content``, models included, with its passwords readable. Never log the result."""
    # JSON has no infinity or NaN, and Java rejects a line that contains one.
    return to_json(_reveal(content), inf_nan_mode="null")


def plan_response(plan: ApiModel) -> Response:
    return Response(content=dump_json_with_secrets(plan), media_type="application/json")


def _reveal(value: object) -> object:
    if isinstance(value, SecretStr):
        return value.get_secret_value()
    if isinstance(value, ApiModel):
        # A JSON-mode dump would already have masked the secrets.
        return _reveal(value.model_dump(mode="python"))
    if isinstance(value, dict):
        return {key: _reveal(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_reveal(item) for item in value]
    return value
