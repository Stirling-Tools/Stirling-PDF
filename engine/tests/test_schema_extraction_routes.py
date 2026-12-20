from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from stirling.api import app
from stirling.api.dependencies import get_schema_extraction_agent
from stirling.contracts import (
    DocumentScope,
    ExtractedItem,
    ExtractionValidationStatus,
    ExtractStructuredRequest,
    ExtractStructuredResponse,
)

_SCHEMA = {
    "type": "object",
    "properties": {"total": {"type": "number"}},
    "required": ["total"],
    "additionalProperties": False,
}


class RecordingExtractionAgent:
    """Stands in for SchemaExtractionAgent so route tests never call a model."""

    def __init__(self, response: ExtractStructuredResponse) -> None:
        self._response = response
        self.requests: list[ExtractStructuredRequest] = []

    async def extract(self, request: ExtractStructuredRequest) -> ExtractStructuredResponse:
        self.requests.append(request)
        return self._response


@pytest.fixture
def extraction_client() -> Iterator[tuple[TestClient, RecordingExtractionAgent]]:
    agent = RecordingExtractionAgent(
        ExtractStructuredResponse(
            items=[
                ExtractedItem(
                    scope=DocumentScope(),
                    extracted_data={"total": 42.5},
                    validation_status=ExtractionValidationStatus.PASSED,
                )
            ]
        )
    )
    app.dependency_overrides[get_schema_extraction_agent] = lambda: agent
    try:
        yield TestClient(app), agent
    finally:
        app.dependency_overrides.pop(get_schema_extraction_agent, None)


def test_extract_returns_validated_data(extraction_client: tuple[TestClient, RecordingExtractionAgent]) -> None:
    client, agent = extraction_client
    response = client.post(
        "/api/v1/documents/extract",
        json={
            "fileName": "invoice.pdf",
            "pages": [{"pageNumber": 1, "text": "Total due 42.50"}],
            "jsonSchema": _SCHEMA,
            "instructions": "Read the total",
        },
    )

    assert response.status_code == 200
    assert response.json() == {
        "items": [
            {
                "scope": {"kind": "document"},
                "extractedData": {"total": 42.5},
                "validationStatus": "passed",
                "errors": [],
                "rawText": None,
                "inference": None,
            }
        ]
    }
    assert len(agent.requests) == 1
    sent = agent.requests[0]
    assert sent.file_name == "invoice.pdf"
    assert sent.instructions == "Read the total"
    assert sent.scope.value == "document"


def test_extract_accepts_page_scope_and_page_range(
    extraction_client: tuple[TestClient, RecordingExtractionAgent],
) -> None:
    client, agent = extraction_client
    response = client.post(
        "/api/v1/documents/extract",
        json={
            "fileName": "invoice.pdf",
            "pages": [{"pageNumber": 1, "text": "one"}, {"pageNumber": 2, "text": "two"}],
            "jsonSchema": _SCHEMA,
            "scope": "page",
            "pageRange": {"start": 2, "end": 2},
        },
    )

    assert response.status_code == 200
    sent = agent.requests[0]
    assert sent.scope.value == "page"
    assert sent.page_range is not None
    assert (sent.page_range.start, sent.page_range.end) == (2, 2)


def test_extract_rejects_invalid_schema_before_agent_call(
    extraction_client: tuple[TestClient, RecordingExtractionAgent],
) -> None:
    client, agent = extraction_client
    response = client.post(
        "/api/v1/documents/extract",
        json={
            "fileName": "invoice.pdf",
            "pages": [{"pageNumber": 1, "text": "Total due 42.50"}],
            "jsonSchema": {"type": "object", "properties": {"total": {"type": "bogus"}}},
        },
    )

    assert response.status_code == 422
    assert agent.requests == []


def test_extract_rejects_non_object_root_schema_before_agent_call(
    extraction_client: tuple[TestClient, RecordingExtractionAgent],
) -> None:
    client, agent = extraction_client
    response = client.post(
        "/api/v1/documents/extract",
        json={
            "fileName": "invoice.pdf",
            "pages": [{"pageNumber": 1, "text": "Total due 42.50"}],
            "jsonSchema": {"type": "array", "items": {"type": "string"}},
        },
    )

    assert response.status_code == 422
    assert agent.requests == []


def test_extract_rejects_overlong_instructions_before_agent_call(
    extraction_client: tuple[TestClient, RecordingExtractionAgent],
) -> None:
    client, agent = extraction_client
    response = client.post(
        "/api/v1/documents/extract",
        json={
            "fileName": "invoice.pdf",
            "pages": [{"pageNumber": 1, "text": "Total due 42.50"}],
            "jsonSchema": _SCHEMA,
            "instructions": "x" * 2_001,
        },
    )

    assert response.status_code == 422
    assert agent.requests == []
