from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import JsonValue, ValidationError
from pydantic_ai.models.test import TestModel
from pydantic_ai.usage import RunUsage

from stirling.agents.schema_extraction import (
    SchemaExtractionAgent,
    build_prompt,
    parse_json_object,
    select_pages,
    validate_output,
)
from stirling.contracts import (
    DocumentScope,
    ExtractionScopeMode,
    ExtractionValidationStatus,
    ExtractStructuredRequest,
    ExtractStructuredResponse,
    PageRange,
    PageScope,
    PageText,
)
from stirling.services.runtime import AppRuntime

_SCHEMA: dict[str, JsonValue] = {
    "type": "object",
    "properties": {
        "invoice_number": {"type": "string"},
        "total": {"type": "number"},
    },
    "required": ["invoice_number", "total"],
    "additionalProperties": False,
}


def _page(number: int, text: str = "Invoice INV-1 total 42.50") -> PageText:
    return PageText(page_number=number, text=text)


def _request(**overrides: object) -> ExtractStructuredRequest:
    fields: dict[str, object] = {
        "file_name": "invoice.pdf",
        "pages": [_page(1)],
        "json_schema": _SCHEMA,
    }
    fields.update(overrides)
    return ExtractStructuredRequest.model_validate(fields)


def _result(output: str, usage: RunUsage | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        output=output,
        usage=usage or RunUsage(input_tokens=10, output_tokens=5, requests=1),
    )


async def _extract_with_results(
    runtime: AppRuntime, request: ExtractStructuredRequest, *results: SimpleNamespace
) -> tuple[ExtractStructuredResponse, AsyncMock]:
    agent = SchemaExtractionAgent(runtime)
    run_mock = AsyncMock(side_effect=list(results))
    with patch.object(agent._agent, "run", run_mock):
        response = await agent.extract(request)
    return response, run_mock


@pytest.mark.anyio
async def test_document_scope_valid_extraction_passes(runtime: AppRuntime) -> None:
    raw = '{"invoice_number": "INV-1", "total": 42.5}'
    request = _request(instructions="Extract invoice number and total.")

    response, run_mock = await _extract_with_results(
        runtime, request, _result(raw, RunUsage(input_tokens=30, output_tokens=12, requests=1))
    )

    assert len(response.items) == 1
    item = response.items[0]
    assert item.scope == DocumentScope()
    assert item.validation_status is ExtractionValidationStatus.PASSED
    assert item.extracted_data == {"invoice_number": "INV-1", "total": 42.5}
    assert item.errors == []
    assert item.raw_text is None
    assert item.inference is not None
    assert item.inference.input_tokens == 30
    assert item.inference.output_tokens == 12
    assert item.inference.total_tokens == 42
    assert item.inference.duration_ms is not None and item.inference.duration_ms >= 0

    assert run_mock.await_count == 1
    call = run_mock.await_args
    assert call is not None
    prompt = call.args[0]
    assert "untrusted data" in prompt
    assert "Extract invoice number and total." in prompt
    assert "invoice_number" in prompt
    assert "Invoice INV-1 total 42.50" in prompt

    wire = response.model_dump(by_alias=True, exclude_none=True)
    assert wire["items"][0]["scope"] == {"kind": "document"}
    assert wire["items"][0]["validationStatus"] == "passed"
    assert wire["items"][0]["extractedData"] == {"invoice_number": "INV-1", "total": 42.5}
    assert "rawText" not in wire["items"][0]


@pytest.mark.anyio
async def test_agent_runs_through_pydantic_ai_and_reports_usage_without_network(
    runtime: AppRuntime,
) -> None:
    agent = SchemaExtractionAgent(runtime)
    with agent._agent.override(model=TestModel(custom_output_text='{"invoice_number": "INV-9", "total": 9}')):
        response = await agent.extract(_request())

    item = response.items[0]
    assert item.validation_status is ExtractionValidationStatus.PASSED
    assert item.extracted_data == {"invoice_number": "INV-9", "total": 9}
    assert item.errors == []
    assert item.raw_text is None
    assert item.inference is not None
    assert item.inference.total_tokens is not None and item.inference.total_tokens > 0


@pytest.mark.anyio
async def test_invalid_json_output_fails_with_raw_text(runtime: AppRuntime) -> None:
    raw = "Here is the invoice: INV-1 total 42.5"
    response, _ = await _extract_with_results(runtime, _request(), _result(raw))

    item = response.items[0]
    assert item.scope == DocumentScope()
    assert item.validation_status is ExtractionValidationStatus.FAILED
    assert item.extracted_data is None
    assert item.raw_text == raw
    assert item.errors
    assert "not valid JSON" in item.errors[0]


@pytest.mark.anyio
async def test_schema_violation_fails_without_partial_accepted_fields(
    runtime: AppRuntime,
) -> None:
    raw = '{"invoice_number": "INV-1"}'
    response, _ = await _extract_with_results(runtime, _request(), _result(raw))

    item = response.items[0]
    assert item.validation_status is ExtractionValidationStatus.FAILED
    assert item.extracted_data is None
    assert item.raw_text == raw
    assert any("total" in error for error in item.errors)


@pytest.mark.anyio
async def test_extra_field_is_rejected_against_strict_schema(runtime: AppRuntime) -> None:
    raw = '{"invoice_number": "INV-1", "total": 42.5, "accepted": true}'
    response, _ = await _extract_with_results(runtime, _request(), _result(raw))

    item = response.items[0]
    assert item.validation_status is ExtractionValidationStatus.FAILED
    assert item.extracted_data is None
    assert item.raw_text == raw
    assert any("accepted" in error for error in item.errors)


@pytest.mark.anyio
async def test_page_scope_yields_one_item_per_selected_page(runtime: AppRuntime) -> None:
    request = _request(
        pages=[
            _page(1, "Page one says INV-1 total 10"),
            _page(2, "Page two says INV-2 total 20"),
            _page(3, "Page three says INV-3 total 30"),
        ],
        scope=ExtractionScopeMode.PAGE,
        page_range=PageRange(start=1, end=3),
    )
    outputs = [
        _result('{"invoice_number": "INV-1", "total": 10}'),
        _result("not json"),
        _result('{"invoice_number": "INV-3", "total": 30}'),
    ]

    response, run_mock = await _extract_with_results(runtime, request, *outputs)

    assert len(response.items) == 3
    assert [item.scope for item in response.items] == [
        PageScope(page_no=1),
        PageScope(page_no=2),
        PageScope(page_no=3),
    ]
    assert [item.validation_status for item in response.items] == [
        ExtractionValidationStatus.PASSED,
        ExtractionValidationStatus.FAILED,
        ExtractionValidationStatus.PASSED,
    ]
    assert response.items[0].extracted_data == {"invoice_number": "INV-1", "total": 10}
    assert response.items[1].extracted_data is None
    assert response.items[1].raw_text == "not json"
    assert response.items[2].extracted_data == {"invoice_number": "INV-3", "total": 30}
    assert run_mock.await_count == 3
    prompts = [call.args[0] for call in run_mock.await_args_list]
    assert "Page one says" in prompts[0] and "Page two says" not in prompts[0]
    assert "Page two says" in prompts[1] and "Page one says" not in prompts[1]
    assert "Page three says" in prompts[2]

    wire = response.model_dump(by_alias=True, exclude_none=True)
    assert [item["scope"] for item in wire["items"]] == [
        {"kind": "page", "pageNo": 1},
        {"kind": "page", "pageNo": 2},
        {"kind": "page", "pageNo": 3},
    ]


@pytest.mark.anyio
async def test_document_scope_page_range_filters_supplied_pages(runtime: AppRuntime) -> None:
    request = _request(
        pages=[_page(1, "first page"), _page(2, "second page"), _page(3, "third page")],
        page_range=PageRange(start=2, end=3),
    )

    response, run_mock = await _extract_with_results(
        runtime, request, _result('{"invoice_number": "INV-2", "total": 2}')
    )

    assert response.items[0].scope == DocumentScope()
    assert response.items[0].validation_status is ExtractionValidationStatus.PASSED
    call = run_mock.await_args
    assert call is not None
    prompt = call.args[0]
    assert "second page" in prompt
    assert "third page" in prompt
    assert "first page" not in prompt


@pytest.mark.anyio
async def test_document_scope_empty_pages_returns_not_run_without_model_call(
    runtime: AppRuntime,
) -> None:
    response, run_mock = await _extract_with_results(runtime, _request(pages=[]))

    assert len(response.items) == 1
    item = response.items[0]
    assert item.scope == DocumentScope()
    assert item.validation_status is ExtractionValidationStatus.NOT_RUN
    assert item.extracted_data is None
    assert item.raw_text is None
    assert item.errors == ["no pages selected for extraction"]
    assert run_mock.await_count == 0


@pytest.mark.anyio
async def test_page_scope_with_no_pages_returns_no_items(runtime: AppRuntime) -> None:
    response, run_mock = await _extract_with_results(runtime, _request(pages=[], scope=ExtractionScopeMode.PAGE))

    assert response.items == []
    assert run_mock.await_count == 0


@pytest.mark.anyio
async def test_invalid_schema_rejected_before_model_call(runtime: AppRuntime) -> None:
    agent = SchemaExtractionAgent(runtime)
    run_mock = AsyncMock()
    with patch.object(agent._agent, "run", run_mock):
        with pytest.raises(ValidationError):
            _request(json_schema={"type": "object", "properties": {"x": {"type": "nope"}}})
        with pytest.raises(ValidationError):
            _request(json_schema={"type": "array", "items": {"type": "string"}})
        with pytest.raises(ValidationError):
            _request(json_schema={"type": "object", "$ref": "https://example.com/schema.json"})
    assert run_mock.await_count == 0


def test_overlong_instructions_rejected() -> None:
    with pytest.raises(ValidationError):
        _request(instructions="x" * 2_001)


def test_schema_size_depth_and_pages_limits_rejected() -> None:
    with pytest.raises(ValidationError):
        _request(json_schema={"type": "object", "description": "x" * 65_537})

    deep: dict[str, object] = {"type": "string"}
    for _ in range(40):
        deep = {"type": "object", "properties": {"child": deep}}
    with pytest.raises(ValidationError):
        _request(json_schema=deep)

    too_many_pages = [_page(number) for number in range(1, 202)]
    with pytest.raises(ValidationError):
        _request(pages=too_many_pages)


def test_page_range_must_select_a_supplied_page() -> None:
    with pytest.raises(ValidationError):
        _request(pages=[_page(1)], page_range=PageRange(start=2, end=3))
    with pytest.raises(ValidationError):
        _request(pages=[_page(1)], page_range=PageRange(start=3, end=2))


def test_parse_json_object_strips_only_surrounding_code_fence() -> None:
    assert parse_json_object('  {"a": 1}  ') == {"a": 1}
    assert parse_json_object('```json\n{"a": 1}\n```') == {"a": 1}
    with pytest.raises(ValueError):
        parse_json_object("[1, 2]")


def test_validate_output_passes_valid_object_and_rejects_invalid() -> None:
    data, errors = validate_output('{"invoice_number": "INV-1", "total": 42.5}', _SCHEMA)
    assert data == {"invoice_number": "INV-1", "total": 42.5}
    assert errors == []

    data, errors = validate_output('{"invoice_number": 123, "total": "free"}', _SCHEMA)
    assert data is None
    assert len(errors) == 2


def test_select_pages_and_prompt_formatting() -> None:
    request = _request(pages=[_page(1, "one"), _page(2, "two")])
    assert [page.page_number for page in select_pages(request)] == [1, 2]
    prompt = build_prompt(request, select_pages(request))
    assert "[Page 1]\none" in prompt
    assert "[Page 2]\ntwo" in prompt
