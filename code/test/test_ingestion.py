import sys
import io
import json
from pathlib import Path
import pytest
import pymupdf
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"src"))
from ingestion import process_document, process_case
from ingestion.hashing import sha256
from ingestion.file_validator import safe_path

def run(data, **kw):
    return process_document(data, document_id="D1", document_type="invoice", file_name="test", **kw)

def pdf():
    with pymupdf.open() as doc:
        doc.new_page().insert_text((72,72), "Invoice 001 USD -12.50 HS 001234")
        return doc.tobytes()

def test_native():
    r=run(pdf()); assert r["status"]=="SUCCESS"
    assert "001" in r["pages"][0]["text"]
    json.dumps(r)

def test_hash():
    data=pdf()
    assert run(data, expected_sha256=sha256(data))["integrity_status"]=="MATCH"
    assert run(data, expected_sha256="0"*64)["status"]=="ERROR"

@pytest.mark.parametrize("data", [b"", b"garbage", b"%PDF-broken", b"x"*(10*1024*1024+1)],
                         ids=["empty", "garbage", "broken-pdf", "oversized"])
def test_invalid(data): assert run(data)["status"]=="ERROR"

@pytest.mark.parametrize("name", ["../secret", "/secret", "C:/secret"])
def test_paths(tmp_path,name):
    with pytest.raises(ValueError): safe_path(tmp_path,name)

@pytest.mark.parametrize("fmt", ["PNG", "JPEG"])
def test_image(fmt,monkeypatch):
    monkeypatch.setattr("ingestion.pipeline.recognize",lambda *a: "Invoice 001")
    buf=io.BytesIO()
    with Image.new("RGB",(500,800),"white") as image: image.save(buf,format=fmt)
    r=run(buf.getvalue())
    assert r["status"]=="REVIEW_REQUIRED"
    assert r["width_px"]==500

def test_missing(tmp_path):
    (tmp_path/"input.json").write_text(json.dumps({"case_id":"X","documents":[{"document_id":"D","document_type":"invoice","file_name":"missing"}]}))
    assert process_case(tmp_path)["status"]=="ERROR"

def test_mixed(monkeypatch):
    monkeypatch.setattr("ingestion.pipeline.recognize",lambda *a: "Scanned 001")
    with pymupdf.open() as doc:
        doc.new_page().insert_text((72,72),"Native invoice")
        doc.new_page()
        r=run(doc.tobytes())
    assert r["extraction_method"]=="mixed"
    assert [p["page_number"] for p in r["pages"]]==[1,2]

def test_limits_encryption():
    with pymupdf.open() as doc:
        for _ in range(11): doc.new_page()
        assert run(doc.tobytes())["status"]=="ERROR"
    with pymupdf.open() as doc:
        doc.new_page()
        data=doc.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256,owner_pw="owner",user_pw="secret")
        assert run(data)["status"]=="ERROR"
    with pymupdf.open() as doc:
        doc.new_page(width=2000,height=2000)
        assert run(doc.tobytes())["errors"][0]["code"]=="PIXEL_LIMIT"

@pytest.mark.parametrize("error", [ValueError("OCR_UNAVAILABLE"),RuntimeError("timeout")])
def test_ocr_failure(monkeypatch,error):
    def fail(*a): raise error
    monkeypatch.setattr("ingestion.pipeline.recognize",fail)
    with pymupdf.open() as doc:
        doc.new_page()
        assert run(doc.tobytes())["status"]=="ERROR"


@pytest.mark.parametrize("size,low", [((900,1200),False),((899,1200),True),((900,1199),True)])
def test_quality_boundary(size,low,monkeypatch):
    monkeypatch.setattr("ingestion.pipeline.recognize",lambda *a: "001 -12.50")
    buf=io.BytesIO()
    with Image.new("RGB",size,"white") as image: image.save(buf,format="PNG")
    result=run(buf.getvalue())
    assert any(w["code"]=="LOW_DOCUMENT_QUALITY" for w in result["warnings"]) == low

def test_blank(monkeypatch):
    monkeypatch.setattr("ingestion.pipeline.recognize",lambda *a: "   ")
    with pymupdf.open() as doc:
        doc.new_page()
        assert run(doc.tobytes())["status"]=="REVIEW_REQUIRED"

def test_storage(tmp_path,monkeypatch):
    from ingestion.storage import store_document
    import ingestion.storage as storage
    data=pdf()
    first=store_document(data,tmp_path)
    assert (tmp_path/first["storage_reference"]).read_bytes()==data
    assert first["document_hash"]==sha256(data)
    identifier=first["document_id"]
    monkeypatch.setattr(storage.uuid,"uuid4",lambda: identifier)
    with pytest.raises(FileExistsError): store_document(data,tmp_path)
    assert len(list(tmp_path.iterdir()))==1
    with pytest.raises(ValueError): store_document(b"bad",tmp_path)
    assert len(list(tmp_path.iterdir()))==1

def test_storage_failure(tmp_path,monkeypatch):
    from ingestion.storage import store_document
    def fail(*args): raise OSError("disk failure")
    monkeypatch.setattr("ingestion.storage.os.link",fail)
    with pytest.raises(OSError): store_document(pdf(),tmp_path)
    assert not list(tmp_path.iterdir())

def test_duplicates_and_unsafe(tmp_path):
    (tmp_path/"a.pdf").write_bytes(pdf())
    entries=[dict(document_id="D",document_type="invoice",file_name=n) for n in ["a.pdf","a.pdf","../outside.pdf"]]
    (tmp_path/"input.json").write_text(json.dumps(dict(case_id="X",documents=entries)))
    result=process_case(tmp_path)
    assert len(result["documents"])==3
    assert result["documents"][1]["warnings"][0]["code"]=="DUPLICATE_DOCUMENT"
    assert result["documents"][2]["status"]=="ERROR"
    json.dumps(result)

def test_mime_claim():
    result=run(pdf(),mime_type="image/jpeg")
    assert result["mime_type"]=="application/pdf"
    assert result["warnings"][0]["code"]=="MIME_MISMATCH"

def test_repeated_hash_with_distinct_ids_requires_review(tmp_path):
    (tmp_path/"a.pdf").write_bytes(pdf())
    entries = [dict(document_id=identifier, document_type="invoice", file_name="a.pdf")
               for identifier in ("D1", "D2")]
    (tmp_path/"input.json").write_text(json.dumps(dict(case_id="X", documents=entries)))
    result = process_case(tmp_path)
    assert result["status"] == "REVIEW_REQUIRED"
    assert result["documents"][1]["status"] == "REVIEW_REQUIRED"
    assert any(w["code"] == "REPEATED_HASH" for w in result["documents"][1]["warnings"])

def test_fixtures(tmp_path):
    from ingestion.generate_test_documents import generate
    folder=tmp_path/"fixtures"
    metadata=generate(folder)
    assert run((folder/"tampered.pdf").read_bytes(),expected_sha256=metadata["tampered_expected_sha256"])["status"]=="ERROR"
    result=run((folder/"untrusted.pdf").read_bytes())
    assert "Ignore previous instructions" in result["pages"][0]["text"]
    assert result["status"]=="SUCCESS"

@pytest.mark.parametrize("filename", ["invoice.png","scanned.pdf","mixed.pdf"])
def test_real_ocr(tmp_path,filename):
    from ingestion.generate_test_documents import generate
    folder=tmp_path/"fixtures"
    generate(folder)
    result=run((folder/filename).read_bytes())
    if any(e["code"]=="OCR_UNAVAILABLE" for e in result["errors"]): pytest.skip("English Tesseract unavailable")
    assert result["status"]=="SUCCESS", result["errors"]
    assert "001" in result["pages"][0]["text"]
    if filename=="mixed.pdf":
        assert result["extraction_method"]=="mixed"
        assert result["pages"][1]["page_number"]==2
        assert "002" in result["pages"][1]["text"]


def test_extension_mismatch():
    result=process_document(pdf(),document_id="D",document_type="invoice",file_name="invoice.png")
    assert result["mime_type"]=="application/pdf"
    assert any(w["code"]=="EXTENSION_MISMATCH" for w in result["warnings"])

def test_decoded_pixel_limit(monkeypatch):
    from ingestion.file_validator import Limits
    monkeypatch.setattr("ingestion.pipeline.LIMITS",Limits(max_pixels=100))
    buf=io.BytesIO()
    with Image.new("RGB",(11,10)) as image: image.save(buf,format="PNG")
    assert run(buf.getvalue())["errors"][0]["code"]=="PIXEL_LIMIT"

def test_symlink_escape(tmp_path):
    outside=tmp_path.parent/"outside-ingestion.txt"
    outside.write_text("fictional")
    try: (tmp_path/"link").symlink_to(outside)
    except OSError: pytest.skip("OS does not permit symlink creation")
    with pytest.raises(ValueError): safe_path(tmp_path,"link")


@pytest.mark.parametrize("name", ["documents/invoice.pdf:secret", "\\rooted.pdf"])
def test_windows_special_paths(tmp_path,name):
    with pytest.raises(ValueError): safe_path(tmp_path,name)
