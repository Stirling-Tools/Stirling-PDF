from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response

from stirling.agents import UserSpecAgent
from stirling.api.dependencies import get_user_spec_agent
from stirling.api.linked_instance import LINKED_INSTANCE
from stirling.api.plan_json import plan_response
from stirling.contracts import (
    AgentDraftRequest,
    AgentDraftWorkflowResponse,
    AgentRevisionRequest,
    AgentRevisionWorkflowResponse,
)

router = APIRouter(prefix="/api/v1/agents", tags=["agents"])


@router.post("/draft", response_model=AgentDraftWorkflowResponse, openapi_extra=LINKED_INSTANCE)
async def draft_agent(
    request: AgentDraftRequest,
    agent: Annotated[UserSpecAgent, Depends(get_user_spec_agent)],
) -> Response:
    return plan_response(await agent.draft(request))


@router.post("/revise", response_model=AgentRevisionWorkflowResponse, openapi_extra=LINKED_INSTANCE)
async def revise_agent(
    request: AgentRevisionRequest,
    agent: Annotated[UserSpecAgent, Depends(get_user_spec_agent)],
) -> Response:
    return plan_response(await agent.revise(request))
