"""Document registration: validate an uploaded file and pin it to IPFS.

Returns exactly the fields TradeChainLC.submitDocuments needs (CID-based
storage URI and SHA-256), so the frontend can register the document on-chain.
"""

from __future__ import annotations

import hashlib
import io
import re
from typing import Any

from PIL import Image

from ingestion.file_validator import Limits, validate_decoded
from integrations.tradechain import DOCUMENT_TYPES

DOCUMENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
LIMITS = Limits()


class DocumentRejected(ValueError):
    """Raised with a stable code when an upload fails validation."""


def register_document(data: bytes, document_id: str, document_type: str, ipfs, *,
                      file_name: str = "document") -> dict[str, Any]:
    if not DOCUMENT_ID_PATTERN.match(document_id or ""):
        raise DocumentRejected("INVALID_DOCUMENT_ID")
    if document_type not in DOCUMENT_TYPES:
        raise DocumentRejected("UNSUPPORTED_DOCUMENT_TYPE")
    try:
        mime = validate_decoded(data, LIMITS)  # magic bytes, size, PDF/page and image sanity
    except ValueError as exc:
        raise DocumentRejected(str(exc) if str(exc).isupper() else "INVALID_DOCUMENT") from exc
    except Exception as exc:  # malformed containers raise library-specific errors
        raise DocumentRejected("INVALID_DOCUMENT") from exc
    width = height = 0
    if mime != "application/pdf":
        with Image.open(io.BytesIO(data)) as image:
            width, height = image.size
    cid = ipfs.add(data, filename=re.sub(r"[^A-Za-z0-9._-]", "_", file_name)[:80] or "document")
    return {
        "documentId": document_id,
        "docType": DOCUMENT_TYPES.index(document_type),
        "documentType": document_type,
        "storageUri": f"ipfs://{cid}",
        "cid": cid,
        "mimeType": mime,
        "sha256Hash": "0x" + hashlib.sha256(data).hexdigest(),
        "widthPx": width,
        "heightPx": height,
        "sizeBytes": len(data),
        "qualityWarning": bool(mime != "application/pdf" and (width < 900 or height < 1200)),
    }
