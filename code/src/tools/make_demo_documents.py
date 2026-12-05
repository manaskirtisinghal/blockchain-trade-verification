"""Generate the synthetic *corrected* TRN-003 invoice used in the dispute demo.

TRN-003's invoice totals GBP 1,225,048.32, one cent above the LC cap of
GBP 1,225,048.31. The correction lowers the price adjustment by one cent.
This is a clearly labelled extension of the synthetic dataset (FAQ Q35); the
supplied dataset files are read, never modified.

Usage (repository root, PYTHONPATH=code/src;.):
    python -m tools.make_demo_documents
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pymupdf

DATASET = Path("docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1")
OUT = Path("code/demo-data/TRN-003-CORRECTED")
REPLACEMENTS = {"GBP 24020.57": "GBP 24020.56", "GBP 1225048.32": "GBP 1225048.31"}


def build() -> Path:
    source = DATASET / "public_train/cases/TRN-003/documents/commercial_invoice.pdf"
    OUT.mkdir(parents=True, exist_ok=True)
    with pymupdf.open(source) as doc:
        page = doc[0]
        found = {old: len(page.search_for(old)) for old in REPLACEMENTS}
        if any(n != 1 for n in found.values()):
            raise SystemExit(f"expected each value exactly once on the invoice, found {found}")
        # Remove all text (keeping line art), then rewrite every span in its
        # original order so the text layer keeps label/value reading order.
        spans = [span for block in page.get_text("dict")["blocks"] if block.get("type") == 0
                 for line in block["lines"] for span in line["spans"] if span["text"].strip()]
        for span in spans:
            page.add_redact_annot(span["bbox"])
        page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE,
                              graphics=pymupdf.PDF_REDACT_LINE_ART_NONE)
        for span in spans:
            text = REPLACEMENTS.get(span["text"].strip(), span["text"])
            bold = bool(span["flags"] & 16)
            color = span["color"]
            page.insert_text(span["origin"], text, fontsize=span["size"], fontname="hebo" if bold else "helv",
                             color=((color >> 16 & 255) / 255, (color >> 8 & 255) / 255, (color & 255) / 255))
        doc.set_metadata({"title": "Synthetic corrected invoice (TradeChain demo extension)",
                          "subject": "SYNTHETIC DATA - not a real trade document"})
        target = OUT / "commercial_invoice.pdf"
        doc.save(target, garbage=4, deflate=True)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    manifest = {
        "case_id": "TRN-003-CORRECTED",
        "description": "TRN-003 presentation with a corrected invoice (adjustment and total lowered by GBP 0.01).",
        "synthetic_extension": True,
        "base_case": "TRN-003",
        "replaces": {"TRN003-INV": {"file_name": "commercial_invoice.pdf", "sha256": digest}},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return target


if __name__ == "__main__":
    path = build()
    text = pymupdf.open(path)[0].get_text("text")
    assert "GBP 1225048.31" in text and "GBP 1225048.32" not in text, "correction not applied"
    print("wrote", path)
