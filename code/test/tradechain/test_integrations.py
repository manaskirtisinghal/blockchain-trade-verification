"""IPFS client, chain unit conversions, document registration and label parsing."""

import hashlib
import io

import httpx
import pytest
from PIL import Image

from extraction.label_parser import flat_values, fold_diacritics, parse_document
from integrations.ipfs import IPFSClient, IPFSError, cid_from_uri
from integrations.tradechain import decimal_from_units, iso_date, to_plain, units_from_decimal
from services.documents import DocumentRejected, register_document

CID = "bafkreibntgzjk4jmcelq2flkvaotj6u7uwcjbvp45wvxgghcyi5ppuxzku"


def _ipfs(handler, **kw):
    return IPFSClient("http://ipfs:5001", transport=httpx.MockTransport(handler), **kw)


def test_ipfs_add_pins_cidv1_and_returns_cid():
    seen = {}

    def handler(request):
        seen["url"] = str(request.url)
        return httpx.Response(200, json={"Hash": CID})

    assert _ipfs(handler).add(b"data", "x.pdf") == CID
    assert "pin=true" in seen["url"] and "cid-version=1" in seen["url"]


def test_ipfs_rejects_bad_cids_and_oversized_content():
    with pytest.raises(IPFSError):
        _ipfs(lambda r: httpx.Response(200, json={"Hash": "../etc/passwd"})).add(b"x")
    with pytest.raises(ValueError):
        _ipfs(lambda r: httpx.Response(200)).cat("not/a/cid")
    with pytest.raises(IPFSError, match="size limit"):
        _ipfs(lambda r: httpx.Response(200, content=b"x" * 50), max_bytes=10).cat(CID)
    assert _ipfs(lambda r: httpx.Response(200, content=b"%PDF-")).cat(CID) == b"%PDF-"


def test_cid_from_uri():
    assert cid_from_uri(f"ipfs://{CID}") == CID
    for bad in ("/home/user/doc.pdf", "https://x/y", "ipfs://"):
        with pytest.raises(ValueError):
            cid_from_uri(bad)


def test_token_unit_conversions_are_exact():
    assert units_from_decimal("206796.66") == 206_796_660_000
    assert units_from_decimal(0.1 + 0.2) == 300_000
    assert decimal_from_units(1_225_048_310_000) == 1225048.31
    assert iso_date(1772409599) == "2026-03-01"


def test_to_plain_converts_bytes():
    assert to_plain([b"\x01\x02", (1, 2)]) == ["0x0102", [1, 2]]


class FakeIPFS:
    def __init__(self):
        self.added = []

    def add(self, data, filename="document"):
        self.added.append(filename)
        return CID


def _png(width, height):
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def test_register_document_returns_onchain_entry_without_paths():
    data = _png(1000, 1300)
    ipfs = FakeIPFS()
    entry = register_document(data, "INV-1", "commercial_invoice", ipfs, file_name="../../secret dir/inv.png")
    assert entry["storageUri"] == f"ipfs://{CID}" and entry["docType"] == 0
    assert entry["sha256Hash"] == "0x" + hashlib.sha256(data).hexdigest()
    assert (entry["widthPx"], entry["heightPx"], entry["qualityWarning"]) == (1000, 1300, False)
    assert "/" not in ipfs.added[0]


def test_register_document_flags_low_resolution_and_rejects_bad_input():
    assert register_document(_png(400, 500), "D1", "packing_list", FakeIPFS())["qualityWarning"] is True
    with pytest.raises(DocumentRejected, match="INVALID_DOCUMENT_ID"):
        register_document(_png(10, 10), "../x", "packing_list", FakeIPFS())
    with pytest.raises(DocumentRejected, match="UNSUPPORTED_DOCUMENT_TYPE"):
        register_document(_png(10, 10), "D1", "passport", FakeIPFS())
    with pytest.raises(DocumentRejected):
        register_document(b"<html>not a document</html>", "D1", "packing_list", FakeIPFS())


INVOICE_TEXT = """COMMERCIAL INVOICE
Invoice Number: INV-77
Seller / Beneficiary: Nordic Timber OU
Currency: EUR
Total Amount: EUR 1,050.00
"""


def test_label_parser_reads_dataset_labels():
    result = parse_document("commercial_invoice", [[{"page": 1, "text": INVOICE_TEXT}]])
    values = flat_values(result)
    assert values["invoice_number"] == "INV-77"
    assert values["currency"] == "EUR"
    assert values["total_amount"] == 1050.0


def test_label_parser_ocr_consensus_and_diacritic_reconciliation():
    noisy = INVOICE_TEXT.replace("INV-77", "INV-7?")
    variants = [[{"text": INVOICE_TEXT}], [{"text": INVOICE_TEXT}], [{"text": noisy}]]
    result = parse_document("commercial_invoice", variants, method="ocr",
                            expectations={"seller": "Nordic Timber OÜ"})
    assert result["fields"]["invoice_number"]["value"] == "INV-77"
    assert result["fields"]["seller"]["value"] == "Nordic Timber OÜ"
    assert result["fields"]["seller"].get("ocr_reconciliation")
    assert fold_diacritics("OÜ") == fold_diacritics("OU")


def test_label_parser_unknown_type():
    assert parse_document("passport", [[{"text": "x"}]])["error_code"] == "unsupported_document_type"
