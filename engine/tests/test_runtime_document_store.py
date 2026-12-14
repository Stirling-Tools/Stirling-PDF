"""Document-store backend selection: sqlite default, pgvector opt-in fail-fast."""

from __future__ import annotations

import sys

import pytest
from conftest import build_app_settings

from stirling.config import DocumentsBackend
from stirling.documents import SqliteVecStore
from stirling.services.runtime import _build_document_store


def test_sqlite_default_builds_without_pgvector_installed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "stirling.documents.pgvector_store", None)

    store = _build_document_store(build_app_settings())

    assert isinstance(store, SqliteVecStore)


def test_pgvector_backend_fails_fast_naming_optional_group(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setitem(sys.modules, "stirling.documents.pgvector_store", None)
    settings = build_app_settings().model_copy(
        update={
            "documents_backend": DocumentsBackend.PGVECTOR,
            "documents_pgvector_dsn": "postgresql://user:pass@localhost:5432/stirling",
        }
    )

    with pytest.raises(RuntimeError, match="engine-pgvector") as raised:
        _build_document_store(settings)

    assert "sqlite" in str(raised.value)
