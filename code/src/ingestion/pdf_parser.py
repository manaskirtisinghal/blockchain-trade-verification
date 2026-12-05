import math
import pymupdf
from PIL import Image

def extract(data, limits, ocr):
    pages = []
    with pymupdf.open(stream=data, filetype="pdf") as document:
        if document.needs_pass: raise ValueError("ENCRYPTED_PDF")
        if not 0 < len(document) <= limits.max_pages: raise ValueError("PAGE_LIMIT")
        for page in document:
            text = page.get_text("text").strip()
            method = "pdf_text"
            if not any(c.isalnum() for c in text):
                scale = limits.dpi / 72
                if math.ceil(page.rect.width*scale)*math.ceil(page.rect.height*scale) > limits.max_pixels:
                    raise ValueError("PIXEL_LIMIT")
                pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csRGB, alpha=False)
                with Image.frombytes("RGB", (pix.width, pix.height), pix.samples) as image:
                    text = ocr(image)
                method = "ocr"
            pages.append(dict(page_number=page.number+1, text=text, method=method,
                              status="SUCCESS" if text.strip() else "REVIEW_REQUIRED"))
    return pages
