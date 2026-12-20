from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from stirling.agents import SchemaExtractionAgent
from stirling.api.dependencies import get_schema_extraction_agent
from stirling.api.linked_instance import LINKED_INSTANCE
from stirling.contracts import ExtractStructuredRequest, ExtractStructuredResponse

router = APIRouter(prefix="/api/v1/documents/extract", tags=["schema-extraction"])


@router.post("", response_model=ExtractStructuredResponse, openapi_extra=LINKED_INSTANCE)
async def extract_structured(
    request: ExtractStructuredRequest,
    agent: Annotated[SchemaExtractionAgent, Depends(get_schema_extraction_agent)],
) -> ExtractStructuredResponse:
    """Extract structure from supplied page text against the caller's JSON Schema.

    The request is self-contained: the caller sends bounded page text inline, so
    nothing is persisted. Invalid schemas are rejected by request validation
    before the agent (and any model call) runs.
    """
    return await agent.extract(request)
