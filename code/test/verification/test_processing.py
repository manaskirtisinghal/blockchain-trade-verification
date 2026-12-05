import base64
import copy
import hashlib
import io
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from main import app
from api import processing


@pytest.fixture
def payload():
    root = Path(__file__).resolve().parents[3]
    path = root / 'docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1/sample_io/sample_input.json'
    case = json.loads(path.read_text())
    stream = io.BytesIO()
    with Image.new('RGB', (500, 800), 'white') as image:
        image.save(stream, format='PNG')
    data = stream.getvalue()
    document = copy.deepcopy(case['documents'][0])
    document.update(file_name='invoice.png', mime_type='image/png',
                    width_px=1200, height_px=1600, sha256=hashlib.sha256(data).hexdigest())
    case['documents'] = [document]
    return {'case': case, 'document_contents': {
        document['document_id']: base64.b64encode(data).decode()}}


def pretend_complete(document):
    return dict(document_id=document['document_id'], document_type=document['document_type'],
                extraction_status='success', fields={})


def test_process_preserves_measured_quality_and_prevents_approval(payload, monkeypatch):
    monkeypatch.setattr('ingestion.pipeline.recognize', lambda *args: 'Invoice 001')
    monkeypatch.setattr(processing, 'extract_document', pretend_complete)
    # Isolate the upstream gate from Member 3's already-tested compliance rules.
    monkeypatch.setattr(processing, 'verify_case', lambda *a, **kw: dict(
        recommended_decision='APPROVE', checks=[], discrepancy_codes=[]))
    response = TestClient(app).post('/process', json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body['result']['recommended_decision'] == 'MANUAL_REVIEW'
    document = body['ingestion'][0]
    assert document['width_px'] == 500
    assert document['pages'][0]['text'] == 'Invoice 001'
    assert document['integrity_status'] == 'MATCH'
    assert document['warnings'][0]['code'] == 'LOW_DOCUMENT_QUALITY'
    assert body['result']['checks'][0]['actual']['warnings'] == document['warnings']
    assert body['internal_report']['human_review']['required'] is True


def test_failed_ingestion_never_calls_model(payload, monkeypatch):
    payload['document_contents'] = {}
    def unexpected_model(*args):
        pytest.fail('Corrupt or absent bytes must not reach the model')
    monkeypatch.setattr(processing, 'extract_document', unexpected_model)
    response = TestClient(app).post('/process', json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body['extraction'][0]['error_code'] == 'ingestion_failed'
    assert body['ingestion'][0]['errors'][0]['code'] == 'HASH_MISMATCH'
    assert body['result']['recommended_decision'] != 'APPROVE'


def test_duplicate_documents_not_silently_overwritten(payload, monkeypatch):
    monkeypatch.setattr('ingestion.pipeline.recognize', lambda *args: 'Invoice 001')
    monkeypatch.setattr(processing, 'extract_document', pretend_complete)
    payload['case']['documents'].append(copy.deepcopy(payload['case']['documents'][0]))
    response = TestClient(app).post('/process', json=payload)
    assert response.status_code == 200
    body = response.json()
    assert {w['code'] for w in body['ingestion'][1]['warnings']} >= {
        'REPEATED_HASH', 'DUPLICATE_DOCUMENT'}
    kind = payload['case']['documents'][0]['document_type']
    assert body['result']['extracted_fields'][kind] == {}
    assert body['result']['recommended_decision'] != 'APPROVE'


def test_invalid_base64_is_rejected(payload):
    key = payload['case']['documents'][0]['document_id']
    payload['document_contents'][key] = '!invalid!'
    assert TestClient(app).post('/process', json=payload).status_code == 422


def test_failed_model_requires_review_without_erasing_dispute(payload, monkeypatch):
    monkeypatch.setattr('ingestion.pipeline.recognize', lambda *args: 'Invoice 001')
    monkeypatch.setattr(processing, 'extract_document', lambda document: dict(
        document_id=document['document_id'], document_type=document['document_type'],
        extraction_status='failed', error_code='llm_api_error', fields={}))
    response = TestClient(app).post('/process', json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body['result']['recommended_decision'] == 'DISPUTE'
    assert any(c.get('actual', {}).get('extraction_error') == 'llm_api_error'
               for c in body['result']['checks'] if c['rule_id'] == 'ING-001')
    assert body['internal_report']['human_review']['required'] is True
