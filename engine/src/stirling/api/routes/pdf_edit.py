from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response

from stirling.agents import PdfEditAgent
from stirling.api.dependencies import get_pdf_edit_agent
from stirling.api.linked_instance import LINKED_INSTANCE
from stirling.api.plan_json import plan_response
from stirling.contracts import PdfEditRequest, PdfEditResponse

router = APIRouter(prefix="/api/v1/pdf/edit", tags=["pdf-edit"])


@router.post("", response_model=PdfEditResponse, openapi_extra=LINKED_INSTANCE)
async def pdf_edit(
    request: PdfEditRequest,
    agent: Annotated[PdfEditAgent, Depends(get_pdf_edit_agent)],
) -> Response:
    return plan_response(await agent.handle(request))
