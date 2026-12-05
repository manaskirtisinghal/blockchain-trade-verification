import os
import shutil
from pathlib import Path
import pytesseract
from PIL import ImageOps, ImageEnhance

def recognize(image, timeout: float) -> str:
    command = os.environ.get("TESSERACT_CMD") or shutil.which("tesseract")
    if not command:
        candidate = Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe")
        if candidate.is_file(): command = str(candidate)
    if not command: raise ValueError("OCR_UNAVAILABLE")
    pytesseract.pytesseract.tesseract_cmd = command
    with ImageOps.exif_transpose(image) as oriented:
        with ImageOps.grayscale(oriented) as gray:
            if timeout <= 0: raise ValueError("PROCESSING_TIMEOUT")
            with ImageEnhance.Contrast(gray).enhance(1.1) as prepared:
                try:
                    return pytesseract.image_to_string(prepared, lang="eng", config="--psm 6", timeout=timeout).strip()
                except pytesseract.TesseractNotFoundError:
                    raise ValueError("OCR_UNAVAILABLE") from None
                except RuntimeError:
                    raise ValueError("OCR_TIMEOUT") from None
