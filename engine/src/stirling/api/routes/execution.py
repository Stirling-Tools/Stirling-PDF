from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response

from stirling.agents import ExecutionPlanningAgent
from stirling.api.dependencies import get_execution_planning_agent
from stirling.api.linked_instance import LINKED_INSTANCE
from stirling.api.plan_json import plan_response
from stirling.contracts import AgentExecutionRequest, NextExecutionAction

router = APIRouter(prefix="/api/v1/agents", tags=["agents"])


@router.post("/next-action", response_model=NextExecutionAction, openapi_extra=LINKED_INSTANCE)
async def next_action(
    request: AgentExecutionRequest,
    agent: Annotated[ExecutionPlanningAgent, Depends(get_execution_planning_agent)],
) -> Response:
    return plan_response(await agent.next_action(request))
