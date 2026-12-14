"""VoyageAI embeddings over its REST API, spoken directly (no provider SDK).

The `voyageai` SDK pulls PIL, numpy, tokenizers and langchain at import for multimodal,
chunking and local-inference features the engine never uses (~207MB). This model used to
subclass pydantic-ai's OpenAI embedding model instead; it now implements the
`EmbeddingModel` interface over httpx directly, so Voyage embeddings work in
single-provider engine flavours that ship without the OpenAI SDK.
"""

from __future__ import annotations

import os
from collections.abc import Sequence

import httpx
from pydantic_ai.embeddings import EmbeddingResult, EmbeddingSettings
from pydantic_ai.embeddings.base import EmbeddingModel
from pydantic_ai.embeddings.result import EmbedInputType
from pydantic_ai.exceptions import ModelAPIError, ModelHTTPError
from pydantic_ai.usage import RequestUsage

VOYAGE_BASE_URL = "https://api.voyageai.com/v1"
VOYAGE_API_KEY_ENV = "VOYAGE_API_KEY"

# Keeps a keyless engine bootable, and stops the client falling back to OPENAI_API_KEY.
_MISSING_API_KEY = "stirling-voyage-api-key-not-configured"


class VoyageEmbeddingModel(EmbeddingModel):
    """Voyage embeddings via its OpenAI-shaped REST API."""

    _is_stirling_voyage_model = True

    def __init__(
        self,
        model_name: str,
        *,
        api_key: str,
        base_url: str = VOYAGE_BASE_URL,
        http_client: httpx.AsyncClient | None = None,
        settings: EmbeddingSettings | None = None,
    ) -> None:
        super().__init__(settings=settings)
        self._model_name = model_name
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._injected_client = http_client
        self._owned_client: httpx.AsyncClient | None = None

    @property
    def model_name(self) -> str:
        return self._model_name

    @property
    def system(self) -> str:
        return "voyageai"

    @property
    def base_url(self) -> str:
        return self._base_url

    @property
    def configured(self) -> bool:
        """Whether the client has credentials; this does not make a provider request."""
        return self._api_key != _MISSING_API_KEY

    def _client(self) -> httpx.AsyncClient:
        if self._injected_client is not None:
            return self._injected_client
        if self._owned_client is None:
            # Owned for the model's lifetime (embedders are rebuilt on config push);
            # a process-lived client is the same lifecycle the SDK provider had.
            self._owned_client = httpx.AsyncClient()
        return self._owned_client

    async def embed(
        self,
        inputs: str | Sequence[str],
        *,
        input_type: EmbedInputType,
        settings: EmbeddingSettings | None = None,
    ) -> EmbeddingResult:
        """Embed `inputs`, forwarding Voyage's required `input_type` discriminator."""
        if not self.configured:
            raise ValueError(
                f"VoyageAI embeddings need an API key: set {VOYAGE_API_KEY_ENV} "
                "or push one via admin AI settings."
            )
        inputs, settings = self.prepare_embed(inputs, settings)
        # extra_body is declared `object`, so narrow rather than assume a mapping.
        current = settings.get("extra_body")
        extra_body: dict[str, object] = dict(current) if isinstance(current, dict) else {}
        extra_body.setdefault("input_type", input_type)
        payload: dict[str, object] = {
            "input": inputs,
            "model": self._model_name,
            "input_type": extra_body.pop("input_type"),
        }
        payload.update(extra_body)

        try:
            response = await self._client().post(
                f"{self._base_url}/embeddings",
                json=payload,
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
            )
            response.raise_for_status()
        except httpx.HTTPStatusError as e:
            body: object = e.response.text
            try:
                body = e.response.json()
            except ValueError:
                pass
            raise ModelHTTPError(
                status_code=e.response.status_code, model_name=self._model_name, body=body
            ) from e
        except httpx.HTTPError as e:
            raise ModelAPIError(self._model_name, str(e)) from e

        parsed = response.json()
        data = sorted(parsed.get("data", []), key=lambda item: item.get("index", 0))
        embeddings = [item["embedding"] for item in data]
        usage = parsed.get("usage") or {}
        return EmbeddingResult(
            embeddings=embeddings,
            inputs=inputs,
            input_type=input_type,
            usage=RequestUsage(input_tokens=usage.get("total_tokens", 0)),
            model_name=parsed.get("model") or self._model_name,
            provider_name=self.system,
        )


def build_voyage_model(
    model_name: str,
    *,
    api_key: str | None = None,
    base_url: str | None = None,
) -> VoyageEmbeddingModel:
    """Build a Voyage embedding model; a missing key only fails once an embed is attempted."""
    key = api_key or os.environ.get(VOYAGE_API_KEY_ENV) or _MISSING_API_KEY
    return VoyageEmbeddingModel(
        model_name, api_key=key, base_url=base_url or VOYAGE_BASE_URL
    )
