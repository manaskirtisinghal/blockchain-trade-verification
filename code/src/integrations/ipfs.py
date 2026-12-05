"""Kubo (go-ipfs) HTTP RPC client for content-addressed document storage.

Documents and verification reports are stored by content: the CID is derived
from the bytes, so a reference can never silently point to different content.
No local filesystem path is ever exposed to callers.
"""

from __future__ import annotations

import os
import re

import httpx

CID_PATTERN = re.compile(r"^[A-Za-z0-9]{10,128}$")


class IPFSError(RuntimeError):
    """Raised when the IPFS node is unreachable or rejects a request."""


class IPFSClient:
    def __init__(self, api_url: str, timeout_seconds: float = 30.0, max_bytes: int = 10 * 1024 * 1024,
                 transport: httpx.BaseTransport | None = None):
        self.api_url = api_url.rstrip("/")
        self.max_bytes = max_bytes
        self._client = httpx.Client(timeout=timeout_seconds, transport=transport)

    @classmethod
    def from_environment(cls) -> "IPFSClient":
        return cls(os.getenv("IPFS_API_URL", "http://127.0.0.1:5001"))

    def add(self, data: bytes, filename: str = "document") -> str:
        """Pin bytes (CIDv1, raw leaves) and return the CID."""
        try:
            response = self._client.post(
                self.api_url + "/api/v0/add",
                params={"pin": "true", "cid-version": "1", "quieter": "true"},
                files={"file": (filename, data, "application/octet-stream")},
            )
            response.raise_for_status()
            cid = response.json()["Hash"]
        except (httpx.HTTPError, KeyError, ValueError) as exc:
            raise IPFSError(f"add failed: {type(exc).__name__}") from exc
        if not CID_PATTERN.match(cid):
            raise IPFSError("unexpected CID format")
        return cid

    def cat(self, cid: str) -> bytes:
        """Fetch content by CID, enforcing the size limit while streaming."""
        if not CID_PATTERN.match(cid):
            raise ValueError("invalid CID")
        try:
            with self._client.stream("POST", self.api_url + "/api/v0/cat", params={"arg": cid}) as response:
                response.raise_for_status()
                chunks, size = [], 0
                for chunk in response.iter_bytes():
                    size += len(chunk)
                    if size > self.max_bytes:
                        raise IPFSError("content exceeds size limit")
                    chunks.append(chunk)
        except httpx.HTTPError as exc:
            raise IPFSError(f"cat failed: {type(exc).__name__}") from exc
        return b"".join(chunks)

    def available(self) -> bool:
        try:
            return self._client.post(self.api_url + "/api/v0/version", timeout=3).status_code == 200
        except httpx.HTTPError:
            return False


def cid_from_uri(uri: str) -> str:
    """Return the CID of an ``ipfs://<cid>`` URI or raise ValueError."""
    if not uri.startswith("ipfs://"):
        raise ValueError("not an ipfs:// URI")
    cid = uri[len("ipfs://"):].split("/", 1)[0]
    if not CID_PATTERN.match(cid):
        raise ValueError("invalid CID")
    return cid
