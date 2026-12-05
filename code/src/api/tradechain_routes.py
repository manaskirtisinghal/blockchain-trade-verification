"""TradeChain GenAI service routes: document storage, LC verification,
dispute assistance and synthetic demo samples."""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from integrations.ipfs import CID_PATTERN, IPFSError
from integrations.tradechain import ChainError
from services import samples
from services.container import Container, get_container
from services.documents import LIMITS, DocumentRejected, register_document
from services.lc_verification import VerificationError

router = APIRouter()
LC_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
_SERVABLE = {b"%PDF-": "application/pdf", b"\x89PNG\r\n\x1a\n": "image/png", b"\xff\xd8\xff": "image/jpeg"}


def _lc_id(lc_id: str) -> str:
    if not LC_ID_PATTERN.match(lc_id):
        raise HTTPException(422, "invalid LC id")
    return lc_id


class VerifyLCRequest(BaseModel):
    record_on_chain: bool = True


class DisputeAssistRequest(BaseModel):
    submission_version: int | None = Field(default=None, ge=1)


@router.get("/health/dependencies")
def dependencies(c: Container = Depends(get_container)):
    try:
        deployment = c.deployment()
        chain = {"deployed": True, "chain_id": deployment.get("chainId"),
                 "contract": deployment["contracts"]["TradeChainLC"]}
    except ChainError as exc:
        chain = {"deployed": False, "error": str(exc)}
    return {
        "ipfs": c.ipfs.available(),
        "llm": {"enabled": c.llm is not None, "model": getattr(c.llm, "model", None),
                "available": bool(c.llm and c.llm.available())},
        "chain": chain,
    }


@router.post("/documents")
async def upload_document(
    file: UploadFile = File(...),
    document_id: str = Form(...),
    document_type: str = Form(...),
    c: Container = Depends(get_container),
):
    """Validate an uploaded PDF/PNG/JPEG and pin it to IPFS. Returns the entry
    the exporter registers on-chain with submitDocuments."""
    data = await file.read(LIMITS.max_bytes + 1)
    if len(data) > LIMITS.max_bytes:
        raise HTTPException(413, "document exceeds the 10 MB limit")
    try:
        return register_document(data, document_id, document_type, c.ipfs, file_name=file.filename or "document")
    except DocumentRejected as exc:
        raise HTTPException(422, f"document rejected: {exc}") from exc
    except IPFSError as exc:
        raise HTTPException(503, f"IPFS unavailable: {exc}") from exc


@router.get("/documents/{cid}")
def get_document(cid: str, c: Container = Depends(get_container)):
    """Serve a stored document by CID. Only PDF/PNG/JPEG content is served, so
    arbitrary IPFS content can never be rendered as HTML from this origin."""
    if not CID_PATTERN.match(cid):
        raise HTTPException(422, "invalid CID")
    try:
        data = c.ipfs.cat(cid)
    except IPFSError as exc:
        raise HTTPException(502, f"IPFS unavailable: {exc}") from exc
    mime = next((m for magic, m in _SERVABLE.items() if data.startswith(magic)), None)
    if mime is None:
        raise HTTPException(415, "content is not a supported trade document")
    return Response(content=data, media_type=mime, headers={
        "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable"})


@router.post("/lcs/{lc_id}/verify")
def verify_lc(lc_id: str, request: VerifyLCRequest | None = None, c: Container = Depends(get_container)):
    """Run extraction + deterministic rules + AI assessment on the active
    submission and (by default) record the result on-chain as VERIFIER."""
    lc_id = _lc_id(lc_id)
    try:
        return c.verification().verify(lc_id, record_on_chain=(request or VerifyLCRequest()).record_on_chain)
    except (VerificationError, ChainError) as exc:
        raise HTTPException(409, str(exc)) from exc


@router.post("/lcs/{lc_id}/dispute-assist")
def dispute_assist(lc_id: str, request: DisputeAssistRequest | None = None, c: Container = Depends(get_container)):
    lc_id = _lc_id(lc_id)
    try:
        return c.verification().dispute_assistance(lc_id, (request or DisputeAssistRequest()).submission_version)
    except (VerificationError, ChainError) as exc:
        raise HTTPException(409, str(exc)) from exc


@router.get("/samples")
def list_samples():
    return {"items": samples.list_samples()}


@router.get("/samples/{case_id}")
def get_sample(case_id: str, c: Container = Depends(get_container)):
    try:
        return samples.sample_summary(case_id, c.deployment())
    except KeyError as exc:
        raise HTTPException(404, "unknown sample case") from exc
    except (ChainError, ValueError) as exc:
        raise HTTPException(409, str(exc)) from exc


@router.post("/samples/{case_id}/documents")
def pin_sample(case_id: str, c: Container = Depends(get_container)):
    """Pin a sample case's synthetic documents to IPFS for on-chain registration."""
    try:
        return {"case_id": case_id, "documents": samples.pin_sample_documents(case_id, c.ipfs)}
    except KeyError as exc:
        raise HTTPException(404, "unknown sample case") from exc
    except DocumentRejected as exc:
        raise HTTPException(422, f"document rejected: {exc}") from exc
    except IPFSError as exc:
        raise HTTPException(503, f"IPFS unavailable: {exc}") from exc
