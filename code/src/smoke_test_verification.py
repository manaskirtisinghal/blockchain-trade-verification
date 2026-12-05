"""Run a real dataset case through /process without writing document contents."""
import argparse
import base64
import json
import os
from pathlib import Path

from fastapi.testclient import TestClient
from ingestion.file_validator import safe_path
from main import app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--case', default='TRN-003')
    args = parser.parse_args()
    dataset = Path(os.getenv('TRADECHAIN_DATASET',
        'docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1'))
    root = safe_path(dataset / ('public_train' if args.case.startswith('TRN') else 'public_challenge') / 'cases', args.case)
    case = json.loads((root / 'input.json').read_text(encoding='utf-8'))
    contents = {d['document_id']: base64.b64encode(safe_path(root, d['file_name']).read_bytes()).decode()
                for d in case['documents']}
    response = TestClient(app).post('/process', json=dict(case=case, document_contents=contents))
    if response.status_code != 200:
        print(json.dumps(dict(case_id=case['case_id'], http_status=response.status_code)))
        return 1
    body = response.json()
    hashes = [c['outcome'] for c in body['result']['checks'] if c['rule_id'] == 'HASH-001']
    extractions = [dict(document_id=e['document_id'], status=e['extraction_status'],
                        error_code=e.get('error_code')) for e in body['extraction']]
    print(json.dumps(dict(case_id=case['case_id'], http_status=response.status_code,
        ingestion=[d['status'] for d in body['ingestion']], extraction=extractions,
        decision=body['result']['recommended_decision'], hash_checks=hashes,
        human_review=body['internal_report']['human_review']['required'])))
    return 0 if hashes and all(h == 'PASS' for h in hashes) and all(
        e['status'] != 'failed' for e in extractions) and all(
        d['status'] != 'ERROR' for d in body['ingestion']) else 1


if __name__ == '__main__':
    raise SystemExit(main())
