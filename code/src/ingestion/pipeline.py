import io
import json
import time
from pathlib import Path
from PIL import Image
from .file_validator import Limits, safe_path, validate_bytes
from .hashing import sha256
from .ocr_engine import recognize
from .pdf_parser import extract

LIMITS = Limits()

def issue(code):
    return {"code": code, "message": code.replace("_", " ").capitalize()}

def process_document(file_bytes: bytes, *, document_id: str, document_type: str,
                     file_name: str, expected_sha256: str | None = None,
                     mime_type: str | None = None) -> dict:
    start = time.monotonic()
    result = dict(document_id=document_id, document_type=document_type, file_name=file_name,
                  mime_type=None, document_hash=sha256(file_bytes), expected_sha256=expected_sha256,
                  integrity_status="NOT_PROVIDED", extraction_method="none", page_count=0,
                  width_px=None, height_px=None, pages=[], warnings=[], errors=[], status="ERROR",
                  processing_time_ms=0)
    def ocr(image):
        remaining = LIMITS.total_seconds - (time.monotonic()-start)
        if remaining <= 0: raise ValueError("PROCESSING_TIMEOUT")
        return recognize(image, min(LIMITS.ocr_timeout, remaining))
    try:
        if expected_sha256 is not None:
            result["integrity_status"] = "MATCH" if expected_sha256 == result["document_hash"] else "MISMATCH"
            if result["integrity_status"] == "MISMATCH": raise ValueError("HASH_MISMATCH")
        actual = validate_bytes(file_bytes, LIMITS)
        result["mime_type"] = actual
        extension = Path(file_name).suffix.lower()
        expected_extensions = {"application/pdf": {".pdf"}, "image/png": {".png"}, "image/jpeg": {".jpg", ".jpeg"}}
        if extension and extension not in expected_extensions[actual]: result["warnings"].append(issue("EXTENSION_MISMATCH"))
        if mime_type and mime_type != actual: result["warnings"].append(issue("MIME_MISMATCH"))
        if actual == "application/pdf":
            result["pages"] = extract(file_bytes, LIMITS, ocr)
        else:
            with Image.open(io.BytesIO(file_bytes)) as image:
                if image.format not in ("PNG", "JPEG"): raise ValueError("UNSUPPORTED_FORMAT")
                width, height = image.size
                result.update(width_px=width, height_px=height)
                if width*height > LIMITS.max_pixels: raise ValueError("PIXEL_LIMIT")
                image.verify()
            if width < 900 or height < 1200: result["warnings"].append(issue("LOW_DOCUMENT_QUALITY"))
            with Image.open(io.BytesIO(file_bytes)) as image:
                text = ocr(image)
            result["pages"] = [dict(page_number=1, text=text, method="ocr", status="SUCCESS" if text.strip() else "REVIEW_REQUIRED")]
        result["page_count"] = len(result["pages"])
        methods = {p["method"] for p in result["pages"]}
        result["extraction_method"] = next(iter(methods)) if len(methods)==1 else "mixed"
        if any(p["status"] != "SUCCESS" for p in result["pages"]): result["warnings"].append(issue("UNREADABLE_TEXT"))
        if time.monotonic()-start > LIMITS.total_seconds: raise ValueError("PROCESSING_TIMEOUT")
        result["status"] = "REVIEW_REQUIRED" if result["warnings"] else "SUCCESS"
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else "EXTRACTION_FAILED"
        if len(code)>80 or not code.replace("_", "").isupper(): code = "EXTRACTION_FAILED"
        result["errors"].append(issue(code))
        result["status"] = "ERROR"
    result["processing_time_ms"] = round((time.monotonic()-start)*1000)
    return result

def process_case(case_directory: Path) -> dict:
    root = Path(case_directory).resolve()
    result = dict(case_id=None, documents=[], warnings=[], errors=[], status="ERROR")
    try:
        manifest_path = safe_path(root, "input.json")
        if manifest_path.stat().st_size > LIMITS.max_bytes: raise ValueError("MANIFEST_TOO_LARGE")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        result["case_id"] = manifest["case_id"]
        entries = manifest["documents"]
        if not isinstance(entries, list): raise ValueError("INVALID_MANIFEST")
    except Exception:
        result["errors"].append(issue("INVALID_MANIFEST")); return result
    ids, hashes = set(), set()
    for entry in entries:
        metadata = {k: entry.get(k) for k in ("document_id", "document_type", "file_name", "mime_type")} if isinstance(entry, dict) else {}
        metadata["expected_sha256"] = entry.get("sha256") if isinstance(entry, dict) else None
        try:
            if not all(isinstance(metadata.get(k), str) for k in ("document_id", "document_type", "file_name")): raise ValueError("INVALID_MANIFEST_ENTRY")
            path = safe_path(root, metadata["file_name"])
            with path.open("rb") as stream:
                import os
                if os.fstat(stream.fileno()).st_size > LIMITS.max_bytes: raise ValueError("FILE_TOO_LARGE")
                data = stream.read(LIMITS.max_bytes+1)
            document = process_document(data, **metadata)
        except Exception as error:
            document = process_document(b"", **{k: metadata.get(k) for k in ("document_id", "document_type", "file_name", "expected_sha256", "mime_type")})
            document["errors"] = [issue(str(error) if isinstance(error, ValueError) else "FILE_UNAVAILABLE")]
        if isinstance(metadata.get("document_id"), str) and metadata.get("document_id") in ids:
            warning = issue("DUPLICATE_DOCUMENT")
            result["warnings"].append(warning); document["warnings"].append(warning)
            if document["status"] == "SUCCESS": document["status"] = "REVIEW_REQUIRED"
        ids.add(metadata.get("document_id") if isinstance(metadata.get("document_id"), str) else None)
        digest = document["document_hash"]
        if digest in hashes and not document["errors"]:
            document["warnings"].append(issue("REPEATED_HASH"))
            if document["status"] == "SUCCESS": document["status"] = "REVIEW_REQUIRED"
        hashes.add(digest)
        result["documents"].append(document)
    statuses = {d["status"] for d in result["documents"]}
    result["status"] = "ERROR" if "ERROR" in statuses else "REVIEW_REQUIRED" if result["warnings"] or "REVIEW_REQUIRED" in statuses else "SUCCESS"
    return result
