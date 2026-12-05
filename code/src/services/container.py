"""Lazily-built service singletons configured from the environment.

Routes depend on ``get_container`` so tests can inject fakes through
``app.dependency_overrides`` without any network access.
"""

from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from genai.llm import OllamaClient
from innovation.duplicates import InvoiceRegistry
from integrations.ipfs import IPFSClient
from integrations.tradechain import ChainError, TradeChainClient
from services.lc_verification import LCVerificationService


@dataclass
class Container:
    ipfs: IPFSClient
    registry: InvoiceRegistry
    llm: Any | None
    _chain: TradeChainClient | None = None
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def deployment(self) -> dict[str, Any]:
        path = Path(os.getenv("DEPLOYMENT_FILE", "code/blockchain/deployments/localhost.json"))
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise ChainError("deployment manifest unavailable; is the chain deployed?") from exc

    def chain(self) -> TradeChainClient:
        # Rebuilt when the manifest changes (e.g. a restarted local chain).
        with self._lock:
            deployment = self.deployment()
            if self._chain is None or self._chain.deployment != deployment:
                self._chain = TradeChainClient.from_environment()
            return self._chain

    def verification(self) -> LCVerificationService:
        return LCVerificationService(self.chain(), self.ipfs, self.registry, self.llm)


_container: Container | None = None
_container_lock = threading.Lock()


def get_container() -> Container:
    global _container
    with _container_lock:
        if _container is None:
            _container = Container(
                ipfs=IPFSClient.from_environment(),
                registry=InvoiceRegistry(os.getenv("GENAI_DB_PATH", "data/genai.db")),
                llm=OllamaClient.from_environment(),
            )
        return _container
