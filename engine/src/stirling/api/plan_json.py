"""JSON for responses whose plan the caller will run.

Pydantic masks secrets in every JSON dump, FastAPI's own included, which is what prompts and
logs need. A plan only works with the real values, so routes that return one encode it here.
"""

from __future__ import annotations

import json

from fastapi import Response
from pydantic import SecretStr
from pydantic_core import to_jsonable_python

from stirling.models import ApiModel


def dump_json_with_secrets(content: object) -> bytes:
    """Encode ``content``, models included, with its passwords readable. Never log the result."""
    return json.dumps(content, default=_encode).encode("utf-8")


def plan_response(plan: ApiModel) -> Response:
    return Response(content=dump_json_with_secrets(plan), media_type="application/json")


def _encode(value: object) -> object:
    if isinstance(value, SecretStr):
        return value.get_secret_value()
    if isinstance(value, ApiModel):
        # A JSON-mode dump would already have masked the secrets.
        return value.model_dump(mode="python")
    return to_jsonable_python(value)
