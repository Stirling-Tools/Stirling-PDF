"""Contracts for schema-driven structured data extraction.

The caller supplies the JSON Schema and the page text; the engine returns one
item per requested scope with schema-validated data or a documented failure.
"""

from __future__ import annotations

import json
from enum import StrEnum
from typing import Annotated, Literal

from jsonschema import Draft202012Validator  # pyrefly: ignore [untyped-import]
from jsonschema.exceptions import SchemaError  # pyrefly: ignore [untyped-import]
from pydantic import Field, JsonValue, model_validator

from stirling.models import ApiModel

from .documents import PageRange, PageText

MAX_JSON_SCHEMA_CHARS = 65_536
MAX_JSON_SCHEMA_NODES = 2_000
MAX_JSON_SCHEMA_DEPTH = 32
MAX_INSTRUCTIONS_CHARS = 2_000
MAX_EXTRACTION_PAGES = 200
MAX_EXTRACTION_CHARS = 200_000


class ExtractionScopeMode(StrEnum):
    """Requested extraction granularity.

    ``document`` is the default: one model pass over all selected pages yields a
    single item. ``page`` runs one pass per selected page and yields one item
    per selected page.
    """

    DOCUMENT = "document"
    PAGE = "page"


class PageScope(ApiModel):
    """Scope of an item extracted from one page (1-based page number)."""

    kind: Literal["page"] = "page"
    page_no: int = Field(ge=1)


class DocumentScope(ApiModel):
    """Scope of an item extracted across the whole selected document window."""

    kind: Literal["document"] = "document"


type ExtractionScope = Annotated[PageScope | DocumentScope, Field(discriminator="kind")]


class ExtractionValidationStatus(StrEnum):
    """Whether the model output passed JSON Schema validation."""

    PASSED = "passed"
    FAILED = "failed"
    NOT_RUN = "not_run"


class ExtractionInferenceMetadata(ApiModel):
    """Token usage and elapsed time for the model pass, when available."""

    input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)
    duration_ms: int | None = Field(default=None, ge=0)


class ExtractStructuredRequest(ApiModel):
    """Request body for ``POST /api/v1/documents/extract``.

    ``pages`` carries 1-based ``pageNumber``/``text`` pairs. ``pageRange`` is an
    inclusive 1-based range; when present, only supplied pages inside it are
    sent to the model, and the range must select at least one supplied page.
    ``scope`` defaults to ``document``. ``instructions`` is optional caller
    guidance bounded to ``MAX_INSTRUCTIONS_CHARS``. ``jsonSchema`` must be a
    Draft 2020-12 schema whose root declares ``type: "object"``; its serialized
    size, key/node count and nesting depth are bounded to prevent abuse, and
    only local ``#/...`` ``$ref`` values are accepted.
    """

    file_name: str = Field(min_length=1)
    pages: list[PageText] = Field(default_factory=list)
    page_range: PageRange | None = None
    json_schema: dict[str, JsonValue]
    instructions: str | None = Field(default=None, max_length=MAX_INSTRUCTIONS_CHARS)
    scope: ExtractionScopeMode = ExtractionScopeMode.DOCUMENT

    @model_validator(mode="after")
    def _validate_request(self) -> ExtractStructuredRequest:
        if len(self.pages) > MAX_EXTRACTION_PAGES:
            raise ValueError(f"pages must contain at most {MAX_EXTRACTION_PAGES} entries")
        if sum(len(page.text) for page in self.pages) > MAX_EXTRACTION_CHARS:
            raise ValueError(f"total page text must not exceed {MAX_EXTRACTION_CHARS} characters")
        if self.page_range is not None:
            if self.page_range.end < self.page_range.start:
                raise ValueError("pageRange.end must be greater than or equal to pageRange.start")
            if not any(self.page_range.start <= page.page_number <= self.page_range.end for page in self.pages):
                raise ValueError("pageRange selects no supplied pages")
        validate_json_schema(self.json_schema)
        return self


class ExtractedItem(ApiModel):
    """One extraction result.

    ``extractedData`` is a JSON object when ``validationStatus`` is ``passed``
    and null otherwise, so a failed validation never exposes fields as accepted.
    ``rawText`` holds the model's raw answer only when validation failed and a
    raw answer existed; it is null for passed and not-run items so successful
    responses do not echo document content back. ``errors`` lists validation or
    parsing failures (truncated to a bounded number of messages).
    """

    scope: ExtractionScope
    extracted_data: dict[str, JsonValue] | None = None
    validation_status: ExtractionValidationStatus
    errors: list[str] = Field(default_factory=list)
    raw_text: str | None = None
    inference: ExtractionInferenceMetadata | None = None

    @model_validator(mode="after")
    def _validate_item(self) -> ExtractedItem:
        if self.raw_text is not None and self.validation_status is not ExtractionValidationStatus.FAILED:
            raise ValueError("rawText is only allowed when validationStatus is failed")
        if self.validation_status is ExtractionValidationStatus.PASSED:
            if self.extracted_data is None:
                raise ValueError("extractedData is required when validationStatus is passed")
            if self.errors:
                raise ValueError("errors must be empty when validationStatus is passed")
        elif self.extracted_data is not None:
            raise ValueError("extractedData must be null unless validationStatus is passed")
        if self.validation_status is ExtractionValidationStatus.FAILED and not self.errors:
            raise ValueError("errors must be non-empty when validationStatus is failed")
        return self


class ExtractStructuredResponse(ApiModel):
    """Response body: one item for document scope, or one per page for page scope."""

    items: list[ExtractedItem] = Field(default_factory=list)


def validate_json_schema(schema: dict[str, JsonValue]) -> None:
    """Reject schemas that exceed limits, are not object-rooted, or are not valid Draft 2020-12.

    Raises ``ValueError`` so Pydantic request validation rejects the request with
    HTTP 422 before any model call is made.
    """
    serialized = json.dumps(schema, separators=(",", ":"), ensure_ascii=False)
    if len(serialized) > MAX_JSON_SCHEMA_CHARS:
        raise ValueError(f"jsonSchema must be at most {MAX_JSON_SCHEMA_CHARS} characters")

    stack: list[tuple[JsonValue, int]] = [(schema, 1)]
    nodes = 0
    while stack:
        value, depth = stack.pop()
        if depth > MAX_JSON_SCHEMA_DEPTH:
            raise ValueError(f"jsonSchema nesting must not exceed depth {MAX_JSON_SCHEMA_DEPTH}")
        nodes += 1
        if isinstance(value, dict):
            nodes += len(value)
            if nodes > MAX_JSON_SCHEMA_NODES:
                raise ValueError(f"jsonSchema must contain at most {MAX_JSON_SCHEMA_NODES} nodes")
            for key, child in value.items():
                if key == "$ref" and isinstance(child, str) and not child.startswith("#"):
                    raise ValueError('jsonSchema $ref must be a local "#/..." reference')
                stack.append((child, depth + 1))
        elif isinstance(value, list):
            for child in value:
                stack.append((child, depth + 1))
        if nodes > MAX_JSON_SCHEMA_NODES:
            raise ValueError(f"jsonSchema must contain at most {MAX_JSON_SCHEMA_NODES} nodes")

    if schema.get("type") != "object":
        raise ValueError('jsonSchema root must declare "type": "object"')
    try:
        Draft202012Validator.check_schema(schema)
    except SchemaError as exc:
        raise ValueError(f"invalid jsonSchema: {exc.message}") from exc
