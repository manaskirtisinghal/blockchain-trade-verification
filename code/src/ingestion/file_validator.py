from dataclasses import dataclass
from pathlib import Path, PureWindowsPath

@dataclass(frozen=True)
class Limits:
    max_bytes: int = 10 * 1024 * 1024
    max_pages: int = 10
    max_pixels: int = 20_000_000
    dpi: int = 200
    ocr_timeout: float = 20
    total_seconds: float = 90

def safe_path(root: Path, name: str) -> Path:
    if ":" in name or PureWindowsPath(name).root or Path(name).is_absolute() or PureWindowsPath(name).drive or ".." in name.replace("\\", "/").split("/"):
        raise ValueError("UNSAFE_PATH")
    target = (root / name).resolve()
    if not target.is_relative_to(root.resolve()):
        raise ValueError("UNSAFE_PATH")
    return target

def validate_bytes(data: bytes, limits: Limits) -> str:
    if not data: raise ValueError("EMPTY_FILE")
    if len(data) > limits.max_bytes: raise ValueError("FILE_TOO_LARGE")
    if data.startswith(b"%PDF-"): return "application/pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"): return "image/png"
    if data.startswith(b"\xff\xd8\xff"): return "image/jpeg"
    raise ValueError("UNSUPPORTED_FORMAT")


def validate_decoded(data: bytes, limits: Limits) -> str:
    """Validate containers before persistence, without running OCR."""
    import io
    import pymupdf
    from PIL import Image
    mime = validate_bytes(data, limits)
    if mime == "application/pdf":
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            if doc.needs_pass: raise ValueError("ENCRYPTED_PDF")
            if not 0 < len(doc) <= limits.max_pages: raise ValueError("PAGE_LIMIT")
            for page in doc:
                page.get_text("text")
    else:
        with Image.open(io.BytesIO(data)) as image:
            expected = "PNG" if mime == "image/png" else "JPEG"
            if image.format != expected: raise ValueError("FORMAT_MISMATCH")
            if image.width * image.height > limits.max_pixels: raise ValueError("PIXEL_LIMIT")
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
    return mime
