from __future__ import annotations

import pytest
from pydantic import ValidationError

from stirling.agents import UserSpecAgent
from stirling.contracts import (
    AgentDraft,
    AgentDraftRequest,
    AgentDraftResponse,
    AgentRevisionRequest,
    ConversationMessage,
    EditClarificationRequest,
    EditPlanResponse,
    OrchestratorRequest,
    ToolOperationStep,
)
from stirling.models.tool_models import Angle, FlattenParams, RotatePdfParams, ToolEndpoint
from stirling.services.runtime import AppRuntime


class StubUserSpecAgent(UserSpecAgent):
    def __init__(self, runtime: AppRuntime, draft_result: AgentDraft, revision_result: AgentDraft) -> None:
        super().__init__(runtime)
        self.planned_with_endpoints: list[ToolEndpoint] | None = None
        self.draft_result = draft_result
        self.revision_result = revision_result
        self.edit_plan = EditPlanResponse(
            summary="Rotate the document.",
            steps=[
                ToolOperationStep(
                    tool=ToolEndpoint.ROTATE_PDF,
                    parameters=RotatePdfParams(angle=Angle(90)),
                )
            ],
        )

    async def _build_edit_plan(
        self,
        user_message: str,
        conversation_history: list[ConversationMessage],
        enabled_endpoints: list[ToolEndpoint],
    ) -> EditPlanResponse:
        self.planned_with_endpoints = enabled_endpoints
        return self.edit_plan

    async def _run_draft_agent(self, request: AgentDraftRequest, edit_plan: EditPlanResponse) -> AgentDraft:
        return self.draft_result

    async def _run_revision_agent(self, request: AgentRevisionRequest, edit_plan: EditPlanResponse) -> AgentDraft:
        return self.revision_result


class ClarifyingUserSpecAgent(UserSpecAgent):
    def __init__(self, runtime: AppRuntime) -> None:
        super().__init__(runtime)

    async def _build_edit_plan(
        self,
        user_message: str,
        conversation_history: list[ConversationMessage],
        enabled_endpoints: list[ToolEndpoint],
    ) -> EditClarificationRequest:
        return EditClarificationRequest(
            question="Which pages should be changed?",
            reason="The request does not specify the target pages.",
        )


@pytest.mark.anyio
async def test_user_spec_agent_drafts_agent_spec(runtime: AppRuntime) -> None:
    agent = StubUserSpecAgent(
        runtime,
        AgentDraft(
            name="Invoice Cleanup",
            description="Prepare invoices for review.",
            objective="Normalize invoices before accounting review.",
            steps=[
                ToolOperationStep(
                    tool=ToolEndpoint.ROTATE_PDF,
                    parameters=RotatePdfParams(angle=Angle(90)),
                )
            ],
        ),
        revision_result=AgentDraft(
            name="Unused",
            description="Unused",
            objective="Unused",
            steps=[],
        ),
    )

    response = await agent.draft(
        AgentDraftRequest(
            user_message="Build me an invoice cleanup agent.",
            conversation_history=[
                ConversationMessage(role="user", content="It should handle scanned PDFs."),
            ],
        )
    )

    assert response.outcome == "draft"
    assert response.draft.name == "Invoice Cleanup"
    assert response.draft.steps[0].kind == "tool"


@pytest.mark.anyio
async def test_user_spec_agent_revises_existing_draft(runtime: AppRuntime) -> None:
    current_draft = AgentDraft(
        name="Invoice Cleanup",
        description="Prepare invoices for review.",
        objective="Normalize invoices before accounting review.",
        steps=[
            ToolOperationStep(
                tool=ToolEndpoint.ROTATE_PDF,
                parameters=RotatePdfParams(angle=Angle(90)),
            )
        ],
    )
    agent = StubUserSpecAgent(
        runtime,
        draft_result=current_draft,
        revision_result=AgentDraft(
            name="Invoice Cleanup",
            description="Prepare invoices for review and reduce file size.",
            objective="Normalize invoices before accounting review.",
            steps=[
                ToolOperationStep(
                    tool=ToolEndpoint.ROTATE_PDF,
                    parameters=RotatePdfParams(angle=Angle(90)),
                ),
                ToolOperationStep(
                    tool=ToolEndpoint.FLATTEN,
                    parameters=FlattenParams(flatten_only_forms=False, render_dpi=None),
                ),
            ],
        ),
    )

    response = await agent.revise(
        AgentRevisionRequest(
            user_message="Also compress the files before upload.",
            current_draft=current_draft,
        )
    )

    assert response.outcome == "draft"
    assert len(response.draft.steps) == 2
    assert response.draft.steps[1].kind == "tool"


def test_tool_operation_step_rejects_mismatched_parameters() -> None:
    with pytest.raises(ValidationError):
        ToolOperationStep(
            tool=ToolEndpoint.ROTATE_PDF,
            parameters=FlattenParams(flatten_only_forms=False, render_dpi=None),
        )


@pytest.mark.anyio
async def test_user_spec_agent_propagates_edit_clarification(runtime: AppRuntime) -> None:
    agent = ClarifyingUserSpecAgent(runtime)

    response = await agent.draft(AgentDraftRequest(user_message="Build an agent to rotate some pages."))

    assert isinstance(response, EditClarificationRequest)


def _rotate_draft() -> AgentDraft:
    return AgentDraft(
        name="Rotate",
        description="Rotate pages.",
        objective="Rotate every page.",
        steps=[ToolOperationStep(tool=ToolEndpoint.ROTATE_PDF, parameters=RotatePdfParams(angle=Angle(90)))],
    )


@pytest.mark.anyio
async def test_orchestrated_draft_plans_from_enabled_endpoints(runtime: AppRuntime) -> None:
    agent = StubUserSpecAgent(runtime, draft_result=_rotate_draft(), revision_result=_rotate_draft())

    await agent.orchestrate(
        OrchestratorRequest(
            user_message="Make an automation that rotates every page.",
            enabled_endpoints=[ToolEndpoint.ROTATE_PDF.value, "/api/v1/unknown/endpoint"],
        )
    )

    assert agent.planned_with_endpoints == [ToolEndpoint.ROTATE_PDF]


@pytest.mark.anyio
async def test_draft_with_no_enabled_endpoints_cannot_be_planned(runtime: AppRuntime) -> None:
    response = await UserSpecAgent(runtime).draft(AgentDraftRequest(user_message="Make an automation."))

    assert response.outcome == "cannot_do"


def test_draft_response_serialises_steps_as_endpoint_and_api_parameters() -> None:
    payload = AgentDraftResponse(draft=_rotate_draft()).model_dump(mode="json", by_alias=True)

    assert payload["outcome"] == "draft"
    assert payload["draft"]["steps"] == [
        {"kind": "tool", "tool": "/api/v1/general/rotate-pdf", "parameters": {"angle": 90}}
    ]
