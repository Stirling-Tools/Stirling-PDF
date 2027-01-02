from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass

import pytest
from pydantic import ValidationError
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from stirling.agents import PdfEditAgent, PdfEditParameterSelector, PdfEditPlanSelection
from stirling.agents.pdf_edit import (
    PdfEditNeedContentSelection,
    PdfEditPlanOutput,
    parameter_draft,
    per_file_copy_single_pass,
)
from stirling.contracts import (
    AiFile,
    ConversationMessage,
    EditCannotDoResponse,
    EditClarificationRequest,
    EditPlanResponse,
    ExtractedFileText,
    NeedContentFileRequest,
    NeedContentResponse,
    PdfContentType,
    PdfEditRequest,
    PdfTextSelection,
    SupportedCapability,
    ToolOperationStep,
)
from stirling.models import OPERATIONS, FileId, ParamToolModel
from stirling.models.tool_models import (
    AddPageNumbersParams,
    AddWatermarkParams,
    Angle,
    FlattenParams,
    PdfToCsvParams,
    RotatePdfParams,
    ScalePagesParams,
    SplitPagesParams,
    ToolEndpoint,
)
from stirling.services.runtime import AppRuntime


@dataclass(frozen=True)
class ParameterSelectorCall:
    request: PdfEditRequest
    operation_plan: list[ToolEndpoint]
    operation_index: int
    generated_steps: list[ToolOperationStep]


class RecordingParameterSelector:
    """Test double that records calls and returns predetermined parameter objects per index."""

    def __init__(self, params_by_index: list[ParamToolModel] | None = None) -> None:
        self.calls: list[ParameterSelectorCall] = []
        self._params_by_index = params_by_index

    async def select(
        self,
        request: PdfEditRequest,
        operation_plan: list[ToolEndpoint],
        operation_index: int,
        generated_steps: list[ToolOperationStep],
    ) -> ParamToolModel:
        self.calls.append(
            ParameterSelectorCall(
                request=request,
                operation_plan=operation_plan,
                operation_index=operation_index,
                generated_steps=list(generated_steps),
            )
        )
        if self._params_by_index is not None:
            return self._params_by_index[operation_index]
        if operation_index == 0:
            return RotatePdfParams(angle=Angle(90))
        return FlattenParams(flatten_only_forms=False, render_dpi=None)


class StubPdfEditAgent(PdfEditAgent):
    def __init__(
        self,
        runtime: AppRuntime,
        selection: PdfEditPlanOutput,
        parameter_selector: RecordingParameterSelector | PdfEditParameterSelector | None = None,
        later_selections: list[PdfEditPlanOutput] | None = None,
    ) -> None:
        super().__init__(runtime)
        self.selection = selection
        # Selections handed out on retry, in order, so a test can drive the repair loop.
        self.later_selections = list(later_selections or [])
        self.repair_notes: list[str] = []
        self.per_file_copies: list[bool] = []
        if parameter_selector is not None:
            self.parameter_selector = parameter_selector

    def _classify_operations(self, request: PdfEditRequest) -> tuple[list[ToolEndpoint], list[ToolEndpoint]]:
        # Tests construct requests without `enabled_endpoints`; pretend everything is enabled
        # unless the test explicitly supplies an enabled set.
        if not request.enabled_endpoints:
            return list(OPERATIONS), []
        return super()._classify_operations(request)

    async def _select_plan(
        self,
        request: PdfEditRequest,
        supported_operations: Iterable[ToolEndpoint],
        unavailable_operations: Iterable[ToolEndpoint],
        *,
        allow_need_content: bool = True,
        repair_note: str = "",
        per_file_copy: bool = False,
    ) -> PdfEditPlanOutput:
        self.repair_notes.append(repair_note)
        self.per_file_copies.append(per_file_copy)
        if repair_note and self.later_selections:
            return self.later_selections.pop(0)
        return self.selection


@pytest.mark.anyio
async def test_pdf_edit_agent_builds_multi_step_plan(runtime: AppRuntime) -> None:
    parameter_selector = RecordingParameterSelector()
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.ROTATE_PDF, ToolEndpoint.FLATTEN],
            summary="Rotate the PDF, then compress it.",
            rationale="The pages need reorientation before reducing file size.",
        ),
        parameter_selector=parameter_selector,
    )

    response = await agent.handle(
        PdfEditRequest(
            user_message="Rotate the PDF clockwise and then compress it.",
            files=[AiFile(id=FileId("scan-id"), name="scan.pdf")],
        )
    )

    assert isinstance(response, EditPlanResponse)
    assert response.summary == "Rotate the PDF, then compress it."
    assert response.rationale == "The pages need reorientation before reducing file size."
    assert [step.tool for step in response.steps] == [ToolEndpoint.ROTATE_PDF, ToolEndpoint.FLATTEN]
    assert isinstance(response.steps[0].parameters, RotatePdfParams)
    assert isinstance(response.steps[1].parameters, FlattenParams)


_ANY_SELECTION = PdfEditPlanSelection(operations=[ToolEndpoint.ROTATE_PDF], summary="s", rationale="r")


def test_selection_prompt_says_nothing_about_output_formats(runtime: AppRuntime) -> None:
    # Compatibility is only raised once a plan has actually failed, so the operation list stays
    # about what each tool does. Leaking format hints here re-inflates an already large prompt.
    agent = StubPdfEditAgent(runtime, _ANY_SELECTION)
    prompt = agent._build_selection_prompt(PdfEditRequest(user_message="anything", files=[]), list(OPERATIONS))
    assert "outputs:" not in prompt
    assert "IMAGE (several files)" not in prompt


def test_repair_prompt_offers_reorder_or_telling_the_user(runtime: AppRuntime) -> None:
    # The model decides which: it has the user's intent, and a reorder that changes the result
    # is worse than saying it cannot be done.
    agent = StubPdfEditAgent(runtime, _ANY_SELECTION)
    prompt = agent._build_selection_prompt(
        PdfEditRequest(user_message="anything", files=[]),
        list(OPERATIONS),
        "step 3 (SANITIZE_PDF) accepts PDF but the previous step produces IMAGE.",
    )
    assert "SANITIZE_PDF" in prompt
    assert "different order" in prompt
    assert "cannot_do" in prompt


@pytest.mark.anyio
async def test_pdf_edit_agent_retries_a_plan_whose_steps_cannot_chain(runtime: AppRuntime) -> None:
    # Extracting images emits images, which rotate cannot take. The agent should be told exactly
    # that and get one chance to produce something workable rather than shipping a plan that
    # would fail part-way through execution.
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.EXTRACT_IMAGES, ToolEndpoint.ROTATE_PDF],
            summary="Extract the images, then rotate.",
            rationale="Initial attempt.",
        ),
        later_selections=[
            PdfEditPlanSelection(
                operations=[ToolEndpoint.ROTATE_PDF],
                summary="Rotate the PDF.",
                rationale="Repaired attempt.",
            )
        ],
        parameter_selector=RecordingParameterSelector(),
    )

    response = await agent.handle(
        PdfEditRequest(
            user_message="Pull out the images and rotate them.",
            files=[AiFile(id=FileId("scan-id"), name="scan.pdf")],
        )
    )

    assert isinstance(response, EditPlanResponse)
    assert [step.tool for step in response.steps] == [ToolEndpoint.ROTATE_PDF]
    # First attempt gets no note; the retry is told which transition failed.
    assert agent.repair_notes[0] == ""
    assert "ROTATE_PDF" in agent.repair_notes[1]


@pytest.mark.anyio
async def test_pdf_edit_agent_gives_up_when_the_repaired_plan_still_cannot_chain(
    runtime: AppRuntime,
) -> None:
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.EXTRACT_IMAGES, ToolEndpoint.ROTATE_PDF],
            summary="Extract the images, then rotate.",
            rationale="Initial attempt.",
        ),
    )

    response = await agent.handle(
        PdfEditRequest(
            user_message="Pull out the images and rotate them.",
            files=[AiFile(id=FileId("scan-id"), name="scan.pdf")],
        )
    )

    assert isinstance(response, EditCannotDoResponse)
    assert "No workable order" in response.reason
    # Exactly one retry, not an unbounded loop.
    assert len(agent.repair_notes) == 2


@pytest.mark.anyio
async def test_pdf_edit_agent_accepts_a_chain_that_lines_up(runtime: AppRuntime) -> None:
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.SPLIT_PAGES, ToolEndpoint.ROTATE_PDF],
            summary="Split then rotate.",
            rationale="Splitting fans out; rotate runs per file.",
        ),
        parameter_selector=RecordingParameterSelector(
            [SplitPagesParams(page_numbers="all"), RotatePdfParams(angle=Angle(90))]
        ),
    )

    response = await agent.handle(
        PdfEditRequest(
            user_message="Split the pages and rotate each one.",
            files=[AiFile(id=FileId("scan-id"), name="scan.pdf")],
        )
    )

    # A fan-out is information, not a problem, so no retry.
    assert isinstance(response, EditPlanResponse)
    assert agent.repair_notes == [""]


def _pdf_files(count: int) -> list[AiFile]:
    return [AiFile(id=FileId(f"file-{index}"), name=f"report-{index}.pdf") for index in range(count)]


@pytest.mark.anyio
async def test_pdf_edit_agent_retries_a_per_file_copy_telling_the_model_each_step_runs_on_every_file(
    runtime: AppRuntime,
) -> None:
    parameter_selector = RecordingParameterSelector([PdfToCsvParams(page_numbers="2-4")])
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.PDF_TO_CSV] * 3,
            summary="Convert each PDF to CSV.",
            rationale="One conversion per file.",
        ),
        later_selections=[
            PdfEditPlanSelection(
                operations=[ToolEndpoint.PDF_TO_CSV],
                summary="Convert the PDFs to CSV.",
                rationale="One conversion runs on every file.",
            )
        ],
        parameter_selector=parameter_selector,
    )

    response = await agent.handle(
        PdfEditRequest(user_message="Convert all of these to CSV, only pages 2 to 4.", files=_pdf_files(3))
    )

    assert isinstance(response, EditPlanResponse)
    assert response.steps == [
        ToolOperationStep(tool=ToolEndpoint.PDF_TO_CSV, parameters=PdfToCsvParams(page_numbers="2-4"))
    ]
    assert agent.per_file_copies == [False, True]
    assert [call.operation_plan for call in parameter_selector.calls] == [[ToolEndpoint.PDF_TO_CSV]]


@pytest.mark.anyio
async def test_pdf_edit_agent_gives_a_broken_single_pass_the_reorder_note(runtime: AppRuntime) -> None:
    # Listing each step once would not fix this plan, so it is not treated as a per-file copy.
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.EXTRACT_IMAGES, ToolEndpoint.ROTATE_PDF] * 2,
            summary="Extract the images, then rotate.",
            rationale="Per file.",
        ),
    )

    await agent.handle(PdfEditRequest(user_message="Pull out the images and rotate them.", files=_pdf_files(2)))

    assert agent.per_file_copies == [False, False]


def test_per_file_copy_prompt_says_each_step_runs_on_every_file(runtime: AppRuntime) -> None:
    agent = StubPdfEditAgent(runtime, _ANY_SELECTION)
    prompt = agent._build_selection_prompt(
        PdfEditRequest(user_message="anything", files=_pdf_files(3)),
        list(OPERATIONS),
        "step 2 (PDF_TO_CSV) accepts PDF but the previous step produces CSV.",
        per_file_copy=True,
    )
    assert "once for each of the 3 selected files" in prompt
    assert "List each step once." in prompt
    assert "different order" not in prompt


@pytest.mark.anyio
async def test_pdf_edit_agent_keeps_a_valid_chain_that_repeats_with_the_same_settings(runtime: AppRuntime) -> None:
    # Rotating 90 degrees twice is the same plan as a per-file copy, so a plan that runs is run as
    # the model wrote it.
    rotate = RotatePdfParams(angle=Angle(90))
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.ROTATE_PDF] * 2,
            summary="Rotate both PDFs 90 degrees twice.",
            rationale="Two quarter turns.",
        ),
        parameter_selector=RecordingParameterSelector([rotate, rotate]),
    )

    response = await agent.handle(
        PdfEditRequest(user_message="Rotate both 90 degrees, then 90 degrees again.", files=_pdf_files(2))
    )

    assert isinstance(response, EditPlanResponse)
    assert response.steps == [ToolOperationStep(tool=ToolEndpoint.ROTATE_PDF, parameters=rotate)] * 2


@pytest.mark.anyio
async def test_pdf_edit_agent_keeps_a_step_repeated_with_different_settings(runtime: AppRuntime) -> None:
    draft = AddWatermarkParams(watermark_text="DRAFT", custom_color="#FF0000")
    confidential = AddWatermarkParams(watermark_text="CONFIDENTIAL", custom_color="#0000FF")
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.ADD_WATERMARK] * 2,
            summary="Add two watermarks.",
            rationale="One watermark per text and colour.",
        ),
        parameter_selector=RecordingParameterSelector([draft, confidential]),
    )

    response = await agent.handle(
        PdfEditRequest(
            user_message="Add DRAFT in red and CONFIDENTIAL in blue to both.",
            files=_pdf_files(2),
        )
    )

    assert isinstance(response, EditPlanResponse)
    assert response.steps == [
        ToolOperationStep(tool=ToolEndpoint.ADD_WATERMARK, parameters=draft),
        ToolOperationStep(tool=ToolEndpoint.ADD_WATERMARK, parameters=confidential),
    ]


@pytest.mark.parametrize(
    ("operations", "file_count"),
    [
        ([ToolEndpoint.ROTATE_PDF, ToolEndpoint.ROTATE_PDF], 1),
        ([ToolEndpoint.ROTATE_PDF, ToolEndpoint.ROTATE_PDF], 3),
        ([ToolEndpoint.ROTATE_PDF, ToolEndpoint.FLATTEN, ToolEndpoint.FLATTEN], 3),
        ([ToolEndpoint.MERGE_PDFS], 4),
    ],
)
def test_plans_that_are_not_a_per_file_repetition_have_no_single_pass(
    operations: list[ToolEndpoint], file_count: int
) -> None:
    assert per_file_copy_single_pass(operations, file_count) is None


def test_a_plan_written_out_once_per_file_has_its_single_pass() -> None:
    operations = [ToolEndpoint.ROTATE_PDF, ToolEndpoint.FLATTEN] * 2
    assert per_file_copy_single_pass(operations, 2) == [ToolEndpoint.ROTATE_PDF, ToolEndpoint.FLATTEN]


def test_selection_prompt_says_every_step_runs_on_all_the_files(runtime: AppRuntime) -> None:
    agent = StubPdfEditAgent(runtime, _ANY_SELECTION)
    prompt = agent._build_selection_prompt(PdfEditRequest(user_message="anything", files=_pdf_files(2)), [])
    assert "Files (every step runs on all of them together): report-0.pdf, report-1.pdf" in prompt


def test_plan_selection_schema_tells_the_model_the_plan_runs_on_every_file() -> None:
    description = PdfEditPlanSelection.model_json_schema()["properties"]["operations"]["description"]
    assert "every selected file" in description


@pytest.mark.anyio
async def test_pdf_edit_agent_passes_previous_steps_to_parameter_selector(runtime: AppRuntime) -> None:
    parameter_selector = RecordingParameterSelector()
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.ROTATE_PDF, ToolEndpoint.FLATTEN],
            summary="Rotate the PDF, then compress it.",
            rationale="test rationale",
        ),
        parameter_selector=parameter_selector,
    )

    request = PdfEditRequest(
        user_message="Rotate the PDF clockwise and then compress it.",
        files=[AiFile(id=FileId("scan-id"), name="scan.pdf")],
    )
    response = await agent.handle(request)

    assert isinstance(response, EditPlanResponse)
    assert len(parameter_selector.calls) == 2
    assert parameter_selector.calls[0].operation_index == 0
    assert parameter_selector.calls[0].generated_steps == []
    assert parameter_selector.calls[1].operation_index == 1
    assert parameter_selector.calls[1].generated_steps == [
        ToolOperationStep(
            tool=ToolEndpoint.ROTATE_PDF,
            parameters=RotatePdfParams(angle=Angle(90)),
        )
    ]


@pytest.mark.anyio
async def test_pdf_edit_agent_returns_clarification_without_partial_plan(runtime: AppRuntime) -> None:
    agent = StubPdfEditAgent(
        runtime,
        EditClarificationRequest(
            question="Which pages should be rotated?",
            reason="The request does not say which pages to change.",
        ),
    )

    response = await agent.handle(PdfEditRequest(user_message="Rotate some pages."))

    assert isinstance(response, EditClarificationRequest)


@pytest.mark.anyio
async def test_pdf_edit_agent_returns_cannot_do_without_partial_plan(runtime: AppRuntime) -> None:
    agent = StubPdfEditAgent(
        runtime,
        EditCannotDoResponse(
            reason="This request requires OCR, which is not part of PDF edit planning.",
        ),
    )

    response = await agent.handle(PdfEditRequest(user_message="Read this scan and summarize it."))

    assert isinstance(response, EditCannotDoResponse)


@pytest.mark.anyio
async def test_pdf_edit_agent_returns_need_content_without_building_plan(runtime: AppRuntime) -> None:
    parameter_selector = RecordingParameterSelector()
    agent = StubPdfEditAgent(
        runtime,
        PdfEditNeedContentSelection(
            reason="Need page text to locate the NEW PAGE markers.",
        ),
        parameter_selector=parameter_selector,
    )

    response = await agent.handle(
        PdfEditRequest(
            user_message="Split after every page that says 'NEW PAGE'.",
            files=[AiFile(id=FileId("report-id"), name="report.pdf")],
        )
    )

    assert isinstance(response, NeedContentResponse)
    assert response.resume_with == SupportedCapability.PDF_EDIT
    assert response.files == [
        NeedContentFileRequest(
            file=AiFile(id=FileId("report-id"), name="report.pdf"),
            content_types=[PdfContentType.PAGE_TEXT],
        )
    ]
    assert response.max_pages == runtime.settings.max_pages
    assert response.max_characters == runtime.settings.max_characters
    assert parameter_selector.calls == []


@pytest.mark.anyio
async def test_pdf_edit_agent_builds_selection_agent_matching_content_availability(runtime: AppRuntime) -> None:
    from stirling.agents.pdf_edit import PdfEditSelectionAgent

    agent = PdfEditAgent(runtime)
    captured: list[bool] = []

    def record(
        supported_operations: Iterable[ToolEndpoint],
        unavailable_operations: Iterable[ToolEndpoint],
        *,
        allow_need_content: bool,
    ) -> PdfEditSelectionAgent:
        captured.append(allow_need_content)
        raise _StopSelectionError()

    agent._build_selection_agent = record

    supported = list(OPERATIONS)
    with pytest.raises(_StopSelectionError):
        await agent._select_plan(PdfEditRequest(user_message="Rotate."), supported, [])
    with pytest.raises(_StopSelectionError):
        await agent._select_plan(
            PdfEditRequest(
                user_message="Rotate.",
                page_text=[
                    ExtractedFileText(
                        file_name="report.pdf",
                        pages=[PdfTextSelection(page_number=1, text="content")],
                    )
                ],
            ),
            supported,
            [],
        )
    with pytest.raises(_StopSelectionError):
        await agent._select_plan(PdfEditRequest(user_message="Rotate."), supported, [], allow_need_content=False)

    assert captured == [True, False, False]


@pytest.mark.anyio
async def test_pdf_edit_selection_agent_excludes_need_content_from_schema_when_not_allowed(
    runtime: AppRuntime,
) -> None:
    from stirling.agents.pdf_edit import PdfEditSelectionAgent

    can_request = PdfEditSelectionAgent(runtime, "base", allow_need_content=True)
    cannot_request = PdfEditSelectionAgent(runtime, "base", allow_need_content=False)

    assert PdfEditNeedContentSelection in _agent_output_types(can_request)
    assert PdfEditNeedContentSelection not in _agent_output_types(cannot_request)


def _agent_system_prompt(agent: object) -> str:
    return "".join(getattr(getattr(agent, "agent"), "_system_prompts", ()))


def _agent_output_types(agent: object) -> list[type]:
    native = getattr(getattr(agent, "agent"), "output_type")
    return list(getattr(native, "outputs", []))


class _StopSelectionError(Exception):
    pass


@pytest.mark.anyio
async def test_pdf_edit_agent_passes_page_text_to_parameter_selector(runtime: AppRuntime) -> None:
    parameter_selector = RecordingParameterSelector()
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.ROTATE_PDF],
            summary="Rotate the PDF.",
            rationale="test rationale",
        ),
        parameter_selector=parameter_selector,
    )

    page_text = [
        ExtractedFileText(
            file_name="report.pdf",
            pages=[PdfTextSelection(page_number=1, text="NEW PAGE")],
        )
    ]
    await agent.handle(
        PdfEditRequest(
            user_message="Rotate clockwise.",
            files=[AiFile(id=FileId("report-id"), name="report.pdf")],
            page_text=page_text,
        )
    )

    assert parameter_selector.calls[0].request.page_text == page_text


def test_pdf_edit_request_drops_unknown_enabled_urls() -> None:
    request = PdfEditRequest.model_validate(
        {
            "user_message": "ignore me",
            "enabled_endpoints": [
                ToolEndpoint.COMPRESS_PDF.value,
                "/api/v1/not-a-real/endpoint",
            ],
        }
    )

    assert request.enabled_endpoints == [ToolEndpoint.COMPRESS_PDF]


@pytest.mark.anyio
async def test_pdf_edit_agent_supported_operations_defaults_to_empty(
    runtime: AppRuntime,
) -> None:
    agent = PdfEditAgent(runtime)
    supported, _ = agent._classify_operations(PdfEditRequest(user_message="hi"))

    assert list(supported) == []


@pytest.mark.anyio
async def test_pdf_edit_agent_supported_operations_uses_provided_list(
    runtime: AppRuntime,
) -> None:
    agent = PdfEditAgent(runtime)
    request = PdfEditRequest(
        user_message="Compress this PDF.",
        enabled_endpoints=[ToolEndpoint.FLATTEN, ToolEndpoint.ROTATE_PDF],
    )

    supported, _ = agent._classify_operations(request)

    assert list(supported) == [ToolEndpoint.FLATTEN, ToolEndpoint.ROTATE_PDF]


@pytest.mark.anyio
async def test_pdf_edit_agent_returns_cannot_do_when_no_operations_enabled(
    runtime: AppRuntime,
) -> None:
    agent = PdfEditAgent(runtime)
    response = await agent.handle(PdfEditRequest(user_message="Do anything.", enabled_endpoints=[]))

    assert isinstance(response, EditCannotDoResponse)


def test_pdf_edit_selection_prompt_includes_unavailable_operations(runtime: AppRuntime) -> None:
    agent = PdfEditAgent(runtime)
    request = PdfEditRequest(
        user_message="Run OCR.",
        enabled_endpoints=[ToolEndpoint.FLATTEN],
    )
    supported, unavailable = agent._classify_operations(request)

    selection_agent = agent._build_selection_agent(supported, unavailable, allow_need_content=False)
    system_prompt = "".join(selection_agent.agent._system_prompts)
    prompt = agent._build_selection_prompt(request, supported)

    assert "NOT currently available" in system_prompt
    assert "OCR_PDF" in system_prompt
    assert "OCR_PDF" not in prompt


@pytest.mark.anyio
async def test_pdf_edit_agent_rejects_plan_referencing_unavailable_operations(
    runtime: AppRuntime,
) -> None:
    parameter_selector = RecordingParameterSelector()
    agent = StubPdfEditAgent(
        runtime,
        PdfEditPlanSelection(
            operations=[ToolEndpoint.COMPRESS_PDF],
            summary="Compress.",
            rationale="test rationale",
        ),
        parameter_selector=parameter_selector,
    )

    response = await agent.handle(
        PdfEditRequest(
            user_message="Compress this PDF.",
            enabled_endpoints=[ToolEndpoint.FLATTEN],
        )
    )

    assert isinstance(response, EditCannotDoResponse)
    assert "not available" in response.reason
    assert "COMPRESS_PDF" in response.reason
    assert parameter_selector.calls == []


class RecordingShortlist:
    """Stands in for the runtime shortlist: the test suite has no reachable embedding provider."""

    def __init__(self, selection: list[ToolEndpoint]) -> None:
        self.selection = selection
        self.calls: list[tuple[str, list[ToolEndpoint], int]] = []

    async def select(self, query: str, operations: list[ToolEndpoint], limit: int) -> list[ToolEndpoint]:
        self.calls.append((query, list(operations), limit))
        return self.selection


@pytest.mark.anyio
async def test_pdf_edit_agent_shows_the_planner_only_the_shortlisted_operations(
    runtime: AppRuntime,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from stirling.agents.pdf_edit import PdfEditSelectionAgent

    agent = PdfEditAgent(runtime)
    narrowed = [ToolEndpoint.ROTATE_PDF, ToolEndpoint.ADD_WATERMARK]
    agent.shortlist = RecordingShortlist(narrowed)
    recorded: list[tuple[PdfEditSelectionAgent, str]] = []

    async def record(self: PdfEditSelectionAgent, prompt: str) -> PdfEditPlanOutput:
        recorded.append((self, prompt))
        return _ANY_SELECTION

    monkeypatch.setattr(PdfEditSelectionAgent, "select", record)

    await agent._select_plan(PdfEditRequest(user_message="Rotate it."), list(OPERATIONS), [])

    selection_agent, user_prompt = recorded[0]
    system_prompt = _agent_system_prompt(selection_agent)
    for operation in narrowed:
        assert operation.name in system_prompt
        assert f"- {operation.name} " in user_prompt
    assert ToolEndpoint.SPLIT_PAGES.name not in system_prompt
    assert ToolEndpoint.SPLIT_PAGES.name not in user_prompt


@pytest.mark.anyio
async def test_pdf_edit_agent_ranks_operations_against_the_conversation_not_just_the_last_message(
    runtime: AppRuntime,
) -> None:
    from stirling.agents.pdf_edit import PdfEditSelectionAgent

    agent = PdfEditAgent(runtime)
    shortlist = RecordingShortlist([ToolEndpoint.ADD_WATERMARK])
    agent.shortlist = shortlist

    def record(
        supported_operations: Iterable[ToolEndpoint],
        unavailable_operations: Iterable[ToolEndpoint],
        *,
        allow_need_content: bool,
    ) -> PdfEditSelectionAgent:
        raise _StopSelectionError()

    agent._build_selection_agent = record

    request = PdfEditRequest(
        user_message="do the same to the other file",
        conversation_history=[ConversationMessage(role="user", content="add a watermark saying DRAFT")],
    )
    with pytest.raises(_StopSelectionError):
        await agent._select_plan(request, list(OPERATIONS), [])

    query, operations, limit = shortlist.calls[0]
    assert "watermark" in query
    assert query.endswith("do the same to the other file")
    assert operations == list(OPERATIONS)
    assert limit == runtime.settings.planner_shortlist_size


def test_pdf_edit_agents_share_the_runtime_shortlist(runtime: AppRuntime) -> None:
    assert PdfEditAgent(runtime).shortlist is PdfEditAgent(runtime).shortlist is runtime.operation_shortlist


def test_the_parameter_draft_makes_every_field_required_but_nullable() -> None:
    schema = parameter_draft(AddWatermarkParams).model_json_schema(by_alias=True)

    assert set(schema["required"]) == set(schema["properties"])
    assert {"type": "null"} in schema["properties"]["watermarkText"]["anyOf"]
    assert {"type": "null"} in schema["properties"]["rotation"]["anyOf"]


def test_a_field_without_a_default_stays_non_null_in_the_draft() -> None:
    font_type = parameter_draft(AddPageNumbersParams).model_json_schema(by_alias=True)["properties"]["fontType"]

    assert "anyOf" not in font_type


def test_a_null_in_the_draft_keeps_the_field_default() -> None:
    draft = parameter_draft(AddWatermarkParams)
    nulls = dict.fromkeys(draft.model_json_schema(by_alias=True)["properties"])

    parameters = draft.model_validate({**nulls, "watermarkText": "DRAFT", "rotation": 45}).to_parameters()

    assert parameters == AddWatermarkParams(watermark_text="DRAFT", rotation=45)


def test_the_draft_keeps_the_real_parameter_constraints() -> None:
    draft = parameter_draft(ScalePagesParams)
    nulls = dict.fromkeys(draft.model_json_schema(by_alias=True)["properties"])

    with pytest.raises(ValidationError):
        draft.model_validate({**nulls, "pageSize": "CUSTOM", "customWidth": 100, "customHeight": -5})


@pytest.mark.anyio
async def test_the_parameter_selector_returns_the_values_the_model_set(runtime: AppRuntime) -> None:
    def answer(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        fields = dict.fromkeys(parameter_draft(AddWatermarkParams).model_json_schema(by_alias=True)["properties"])
        return ModelResponse(parts=[TextPart(json.dumps({**fields, "watermarkText": "DRAFT", "opacity": 0.3}))])

    selector = PdfEditParameterSelector(runtime)
    request = PdfEditRequest(user_message="Watermark it DRAFT at 30% opacity", enabled_endpoints=list(OPERATIONS))
    with selector.agent.override(model=FunctionModel(answer, profile={"supports_json_schema_output": True})):
        parameters = await selector.select(request, [ToolEndpoint.ADD_WATERMARK], 0, [])

    assert parameters == AddWatermarkParams(watermark_text="DRAFT", opacity=0.3)
