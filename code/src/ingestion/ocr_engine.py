import os
import shutil
from pathlib import Path
import pytesseract
from PIL import ImageOps, ImageEnhance

def recognize(image, timeout: float, *, psm: int = 6, scale: float = 1.0) -> str:
    """OCR one image. psm/scale allow extra consensus passes; defaults keep the original behaviour."""
    command = os.environ.get("TESSERACT_CMD") or shutil.which("tesseract")
    if not command:
        candidate = Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe")
        if candidate.is_file(): command = str(candidate)
    if not command: raise ValueError("OCR_UNAVAILABLE")
    pytesseract.pytesseract.tesseract_cmd = command
    with ImageOps.exif_transpose(image) as oriented:
        with ImageOps.grayscale(oriented) as gray:
            if timeout <= 0: raise ValueError("PROCESSING_TIMEOUT")
            if scale != 1.0:
                from PIL import Image
                gray = gray.resize((round(gray.width * scale), round(gray.height * scale)), Image.LANCZOS)
            with ImageEnhance.Contrast(gray).enhance(1.1) as prepared:
                try:
                    return pytesseract.image_to_string(prepared, lang="eng", config=f"--psm {int(psm)}", timeout=timeout).strip()
                except pytesseract.TesseractNotFoundError:
                    raise ValueError("OCR_UNAVAILABLE") from None
                except RuntimeError:
                    raise ValueError("OCR_TIMEOUT") from None
