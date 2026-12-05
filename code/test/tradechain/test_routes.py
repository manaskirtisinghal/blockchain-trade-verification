"""TradeChain GenAI routes with a fake service container (no IPFS/chain/LLM)."""

import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from integrations.ipfs import IPFSError
from main import app
from services.container import get_container
from services.lc_verification import VerificationError

CID = "bafkreibntgzjk4jmcelq2flkvaotj6u7uwcjbvp45wvxgghcyi5ppuxzku"


class FakeIPFS:
    def __init__(self, content=b"%PDF-1.7 test"):
        self.content = content

    def add(self, data, filename="document"):
        return CID

    def cat(self, cid):
        if isinstance(self.content, Exception):
            raise self.content
        return self.content

    def available(self):
        return True


class FakeVerification:
    def __init__(self):
        self.calls = []

    def verify(self, lc_id, record_on_chain=True):
        self.calls.append((lc_id, record_on_chain))
        if lc_id == "BAD":
            raise VerificationError("LC is not UNDER_REVIEW")
        return {"lc_id": lc_id, "recommended_decision": "APPROVE", "recorded_on_chain": record_on_chain}

    def dispute_assistance(self, lc_id, version):
        return {"lc_id": lc_id, "submission_version": version, "recommended_path": "RESUBMIT"}


class FakeContainer:
    def __init__(self, ipfs=None):
        self.ipfs = ipfs or FakeIPFS()
        self.llm = None
        self.service = FakeVerification()

    def deployment(self):
        return {"chainId": 31337, "contracts": {"TradeChainLC": "0xabc"}}

    def verification(self):
        return self.service


@pytest.fixture
def make_client():
    def build(container=None):
        container = container or FakeContainer()
        app.dependency_overrides[get_container] = lambda: container
        return TestClient(app), container
    yield build
    app.dependency_overrides.clear()


def _png():
    buffer = io.BytesIO()
    Image.new("RGB", (1000, 1300), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def test_dependencies_report(make_client):
    client, _ = make_client()
    body = client.get("/health/dependencies").json()
    assert body["ipfs"] is True and body["chain"]["deployed"] is True and body["llm"]["enabled"] is False


def test_upload_document_returns_ipfs_entry(make_client):
    client, _ = make_client()
    response = client.post("/documents", data={"document_id": "INV-1", "document_type": "commercial_invoice"},
                           files={"file": ("inv.png", _png(), "image/png")})
    assert response.status_code == 200
    assert response.json()["storageUri"] == f"ipfs://{CID}"


def test_upload_rejects_invalid_documents_and_reports_ipfs_outage(make_client):
    client, _ = make_client()
    bad = client.post("/documents", data={"document_id": "INV-1", "document_type": "commercial_invoice"},
                      files={"file": ("x.html", b"<script>alert(1)</script>", "text/html")})
    assert bad.status_code == 422

    class DownIPFS(FakeIPFS):
        def add(self, data, filename="document"):
            raise IPFSError("connection refused")

    client, _ = make_client(FakeContainer(DownIPFS()))
    down = client.post("/documents", data={"document_id": "INV-1", "document_type": "commercial_invoice"},
                       files={"file": ("inv.png", _png(), "image/png")})
    assert down.status_code == 503


def test_get_document_serves_only_trade_document_types(make_client):
    client, _ = make_client()
    ok = client.get(f"/documents/{CID}")
    assert ok.status_code == 200 and ok.headers["content-type"] == "application/pdf"
    assert ok.headers["x-content-type-options"] == "nosniff"
    client, _ = make_client(FakeContainer(FakeIPFS(b"<html><script>x</script></html>")))
    assert client.get(f"/documents/{CID}").status_code == 415
    assert client.get("/documents/..%2Fsecret").status_code in {404, 422}


def test_verify_and_dispute_assist(make_client):
    client, container = make_client()
    assert client.post("/lcs/TC2600001/verify", json={"record_on_chain": False}).json()["recorded_on_chain"] is False
    assert container.service.calls == [("TC2600001", False)]
    assert client.post("/lcs/BAD/verify").status_code == 409
    assert client.post("/lcs/bad%20id!/verify").status_code == 422
    assist = client.post("/lcs/TC2600001/dispute-assist", json={"submission_version": 2}).json()
    assert assist["submission_version"] == 2
    assert client.post("/lcs/TC2600001/dispute-assist", json={"submission_version": 0}).status_code == 422


def test_unknown_sample_is_404(make_client):
    client, _ = make_client()
    assert client.get("/samples/TRN-999").status_code == 404
    assert client.get("/samples/../../etc").status_code == 404
