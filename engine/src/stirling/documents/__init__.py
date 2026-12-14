from __future__ import annotations

from typing import TYPE_CHECKING

from stirling.documents.embedder import EmbeddingService
from stirling.documents.rag_capability import RagCapability
from stirling.documents.service import DocumentService
from stirling.documents.sqlite_vec_store import SqliteVecStore
from stirling.documents.store import Document, DocumentStore, SearchResult, StoredPage

if TYPE_CHECKING:
    # Optional backend: importing it pulls psycopg/pgvector, which the default
    # sqlite deployment (and the distroless image) does not ship.
    from stirling.documents.pgvector_store import PgVectorStore

__all__ = [
    "Document",
    "DocumentService",
    "DocumentStore",
    "EmbeddingService",
    "PgVectorStore",
    "RagCapability",
    "SearchResult",
    "SqliteVecStore",
    "StoredPage",
]


def __getattr__(name: str) -> object:
    if name == "PgVectorStore":
        from stirling.documents.pgvector_store import PgVectorStore

        return PgVectorStore
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
