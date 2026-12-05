"""Optional private storage; callers must supply a protected, non-served directory."""
import os
import tempfile
import uuid
from pathlib import Path
from .file_validator import Limits, validate_decoded
from .hashing import sha256


def store_document(data: bytes, private_directory: Path, *, limits: Limits = Limits()) -> dict:
    mime = validate_decoded(data, limits)
    extension = {"application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg"}[mime]
    root = Path(private_directory).resolve()
    # Deployment must additionally exclude this directory from every static server.
    if any(part.lower() in {"public", "static", "frontend"} for part in root.parts):
        raise ValueError("PUBLIC_STORAGE_DIRECTORY")
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    identifier = str(uuid.uuid4())
    reference = identifier + extension
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=root, prefix=".upload-", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        # Linking is atomic and fails if the destination already exists.
        os.link(temporary, root / reference)
    finally:
        if temporary is not None: temporary.unlink(missing_ok=True)
    return {"document_id": identifier, "storage_reference": reference, "document_hash": sha256(data)}
