"""Tests for ``PdfQuestionAgent.orchestrate`` — classifier-driven first-turn
routing and prompt pinning. The legacy text-grounded ``handle`` path is
covered separately in ``tests/test_pdf_question_agent.py``.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from unittest.mock import AsyncMock, patch

import pytest

from stirling.agents.pdf_questions import _MATH_SYNTH_SYSTEM_PROMPT, PdfQuestionAgent
from stirling.contracts import (
    AiFile,
    EditPlanResponse,
    MathAuditorToolReportArtifact,
    NeedIngestResponse,
    OrchestratorRequest,
    PdfQuestionAnswerResponse,
    SupportedCapability,
)
from stirling.contracts.ledger import Discrepancy, DiscrepancyKind, Severity, Verdict
from stirling.documents import Document, DocumentService, EmbeddingService, SearchResult
from stirling.models import FileId, UserId
from stirling.models.agent_tool_models import AgentToolId
from stirling.services import current_user_id
from stirling.services.runtime import AppRuntime


@pytest.fixture(autouse=True)
def _set_user_context() -> Iterator[None]:
    token = current_user_id.set(UserId("test-user"))
    try:
        yield
    finally:
        current_user_id.reset(token)


@dataclass
class _StubResult:
    output: str


def _make_verdict() -> Verdict:
    return Verdict(
        session_id="s1",
        discrepancies=[
            Discrepancy(
                page=0,
                kind=DiscrepancyKind.TALLY,
                severity=Severity.ERROR,
                description="Total mismatch.",
                stated="$215,000",
                expected="$215,500",
                context="Revenue row",
            )
        ],
        pages_examined=[0],
        rounds_taken=1,
        summary="One discrepancy.",
        clean=False,
    )


@pytest.mark.anyio
async def test_orchestrate_classifier_true_returns_math_audit_plan(runtime: AppRuntime) -> None:
    """First turn — classifier says math; the response is an EditPlanResponse
    (``outcome=PLAN``) with ``resume_with=PDF_QUESTION``. The caller runs the
    plan and re-invokes the orchestrator with the verdict in artifacts."""
    agent = PdfQuestionAgent(runtime)
    request = OrchestratorRequest(
        user_message="ist die mathematik korrekt?",
        files=[AiFile(id=FileId("report-id"), name="report.pdf")],
    )

    with patch.object(agent._math_intent_classifier, "classify", AsyncMock(return_value=True)):
        response = await agent.orchestrate(request)

    assert isinstance(response, EditPlanResponse)
    assert response.resume_with == SupportedCapability.PDF_QUESTION
    assert len(response.steps) == 1
    assert response.steps[0].tool == AgentToolId.MATH_AUDITOR_AGENT


@pytest.mark.anyio
async def test_orchestrate_resume_synthesises_answer_without_calling_classifier(
    runtime: AppRuntime,
) -> None:
    """Resume turn — Verdict in artifacts. The math-synth LLM is mocked; we
    verify the answer is plumbed through and that the classifier is short-
    circuited (no point asking 'is this math?' when we already have a Verdict)."""
    agent = PdfQuestionAgent(runtime)
    verdict = _make_verdict()
    request = OrchestratorRequest(
        user_message="ist die mathematik korrekt?",
        files=[AiFile(id=FileId("report-id"), name="report.pdf")],
        artifacts=[MathAuditorToolReportArtifact(report=verdict)],
    )
    canned_answer = "Die Summe stimmt nicht: angegeben $215,000, erwartet $215,500."
    classifier_mock = AsyncMock(return_value=False)
    with patch.object(agent._math_synth_agent, "run", return_value=_StubResult(output=canned_answer)):
        with patch.object(agent._math_intent_classifier, "classify", classifier_mock):
            response = await agent.orchestrate(request)

    assert isinstance(response, PdfQuestionAnswerResponse)
    assert response.answer == canned_answer
    classifier_mock.assert_not_called()


def test_math_synth_prompt_requires_verbatim_quoting() -> None:
    """If this prompt is rephrased and drops the verbatim rule, the LLM may
    paraphrase numeric values from the Verdict."""
    assert "verbatim" in _MATH_SYNTH_SYSTEM_PROMPT.lower()


FILE = AiFile(id=FileId("report-id"), name="report.pdf")


@pytest.mark.anyio
async def test_orchestrate_resume_answers_from_the_document_and_the_verdict(runtime: AppRuntime) -> None:
    """A clean Verdict holds no figures, so the document's own text has to reach the prompt."""
    agent = PdfQuestionAgent(runtime)
    verdict = _make_verdict()
    request = OrchestratorRequest(
        user_message="What is the total?", files=[FILE], artifacts=[MathAuditorToolReportArtifact(report=verdict)]
    )
    passage = Document(id="p", text="Total payable: 120.00", metadata={"page_number": "2"})
    run = AsyncMock(return_value=_StubResult(output="120.00"))
    with (
        patch.object(DocumentService, "has_collection", AsyncMock(return_value=True)),
        patch.object(DocumentService, "search", AsyncMock(return_value=[SearchResult(document=passage, score=0.9)])),
        patch.object(agent._math_synth_agent, "run", run),
    ):
        response = await agent.orchestrate(request)

    assert response == PdfQuestionAnswerResponse(answer="120.00")
    assert run.await_args is not None
    prompt = run.await_args.args[0]
    assert "[report.pdf, page 2]\nTotal payable: 120.00" in prompt
    assert verdict.model_dump_json() in prompt


@pytest.mark.anyio
async def test_orchestrate_resume_answers_from_the_verdict_when_search_fails(runtime: AppRuntime) -> None:
    agent = PdfQuestionAgent(runtime)
    verdict = _make_verdict()
    request = OrchestratorRequest(
        user_message="Is it right?", files=[FILE], artifacts=[MathAuditorToolReportArtifact(report=verdict)]
    )
    run = AsyncMock(return_value=_StubResult(output="No"))
    with (
        patch.object(DocumentService, "has_collection", AsyncMock(return_value=True)),
        patch.object(DocumentService, "search", AsyncMock(side_effect=RuntimeError("embedding service down"))),
        patch.object(agent._math_synth_agent, "run", run),
    ):
        response = await agent.orchestrate(request)

    assert response == PdfQuestionAnswerResponse(answer="No")
    assert run.await_args is not None
    assert verdict.model_dump_json() in run.await_args.args[0]


@pytest.mark.anyio
async def test_orchestrate_ingests_before_the_math_check(runtime: AppRuntime) -> None:
    """The caller refuses to ingest after the audit, so the request has to come on the first turn."""
    agent = PdfQuestionAgent(runtime)
    classifier_mock = AsyncMock(return_value=True)
    with (
        patch.object(EmbeddingService, "configured", True),
        patch.object(agent._math_intent_classifier, "classify", classifier_mock),
    ):
        response = await agent.orchestrate(OrchestratorRequest(user_message="Check the totals", files=[FILE]))

    assert isinstance(response, NeedIngestResponse)
    assert response.files_to_ingest == [FILE]
    classifier_mock.assert_not_called()


@pytest.mark.anyio
async def test_orchestrate_audits_without_an_embedding_model(runtime: AppRuntime) -> None:
    agent = PdfQuestionAgent(runtime)
    with (
        patch.object(EmbeddingService, "configured", False),
        patch.object(agent._math_intent_classifier, "classify", AsyncMock(return_value=True)),
    ):
        response = await agent.orchestrate(OrchestratorRequest(user_message="Check the totals", files=[FILE]))

    assert isinstance(response, EditPlanResponse)
