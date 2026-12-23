"""Local CPU embeddings with lazy sentence-transformers loading and test fallback."""

from __future__ import annotations

import hashlib
import math
import os
import re
from abc import ABC, abstractmethod
from collections.abc import Sequence
from typing import Any

DEFAULT_EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2"
OFFLINE_EMBEDDING_MODEL = "offline-hash-test-embedder-v1"
_TOKEN_RE = re.compile(r"[a-z0-9_]+")


class Embedder(ABC):
    """Abstract text embedding provider producing L2-normalized float vectors."""

    @property
    @abstractmethod
    def dimension(self) -> int: ...

    @property
    @abstractmethod
    def model_name(self) -> str: ...

    @property
    @abstractmethod
    def is_neural(self) -> bool:
        """True only for genuine neural embedding models (never test hash fallbacks)."""

    @abstractmethod
    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]:
        return self.embed_documents([text])[0]


class OfflineTestEmbedder(Embedder):
    """Deterministic signed feature-hashing embedder strictly for fast offline unit tests.

    WARNING: This is NOT a neural embedding model and must never be misrepresented as one.
    Activated explicitly via ``OFFLINE_TEST_EMBEDDINGS=1``.
    """

    def __init__(self, dimension: int = 384) -> None:
        if dimension < 32:
            raise ValueError("dimension must be >= 32")
        self._dimension = dimension

    @property
    def dimension(self) -> int:
        return self._dimension

    @property
    def model_name(self) -> str:
        return OFFLINE_EMBEDDING_MODEL

    @property
    def is_neural(self) -> bool:
        return False

    def _encode_one(self, text: str) -> list[float]:
        vec = [0.0] * self._dimension
        tokens = _TOKEN_RE.findall(text.lower())
        if not tokens:
            return vec

        features: list[tuple[str, float]] = []
        for tok in tokens:
            features.append((f"w:{tok}", 1.5))
            if len(tok) >= 4:
                for i in range(len(tok) - 2):
                    features.append((f"g:{tok[i : i + 3]}", 0.5))

        for feat, weight in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            idx = int.from_bytes(digest[:4], "little") % self._dimension
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[idx] += sign * weight

        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0.0:
            vec = [v / norm for v in vec]
        return vec

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._encode_one(t) for t in texts]


class SentenceTransformerEmbedder(Embedder):
    """Lazy-loading local CPU SentenceTransformer embedder."""

    def __init__(self, model_name: str = DEFAULT_EMBEDDING_MODEL, dimension: int = 384) -> None:
        self._model_name = model_name
        self._dimension = dimension
        self._model: Any | None = None

    @property
    def dimension(self) -> int:
        if self._model is not None and hasattr(self._model, "get_sentence_embedding_dimension"):
            dim = self._model.get_sentence_embedding_dimension()
            if isinstance(dim, int) and dim > 0:
                return dim
        return self._dimension

    @property
    def model_name(self) -> str:
        return self._model_name

    @property
    def is_neural(self) -> bool:
        return True

    def _ensure_loaded(self) -> Any:
        if self._model is None:
            from sentence_transformers import SentenceTransformer

            self._model = SentenceTransformer(self._model_name, device="cpu")
        return self._model

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        if not texts:
            return []
        model = self._ensure_loaded()
        vectors = model.encode(
            list(texts),
            batch_size=32,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        return [[float(x) for x in row] for row in vectors]


def get_embedder(model_name: str | None = None) -> Embedder:
    """Create the configured embedder.

    Uses ``OfflineTestEmbedder`` ONLY when ``OFFLINE_TEST_EMBEDDINGS=1`` is explicitly set;
    otherwise returns a lazy CPU ``SentenceTransformerEmbedder``.
    """
    if os.getenv("OFFLINE_TEST_EMBEDDINGS") == "1":
        return OfflineTestEmbedder()
    resolved_model = model_name or os.getenv("EMBEDDING_MODEL") or DEFAULT_EMBEDDING_MODEL
    return SentenceTransformerEmbedder(model_name=resolved_model)
