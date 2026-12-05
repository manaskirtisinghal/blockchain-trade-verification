# TradeChain compliance service

The service compares extracted document fields with the submitted LC using
deterministic Python rules. A clean case is automatically recommended as
`APPROVE`; a blocking discrepancy is `DISPUTE`; missing or review-worthy
information remains `MANUAL_REVIEW`. Every outcome requires human review:
disputes require detailed document review, while non-disputes require a human
yes/no confirmation. An automated recommendation does not authorize or
release funds. Bank authorization remains a separate step.

## Run locally (Windows CMD)

From the repository root:

```cmd
cd /d code
python -m pip install -r requirements.txt
set PYTHONPATH=src
python -m uvicorn main:app --app-dir src --host 0.0.0.0 --port 8000
```

The API provides `GET /health`, `GET /rules`, and `POST /verify`. Interactive
API documentation is available at `http://localhost:8000/docs`.

`POST /process` accepts `case` and `document_contents` (base64 bytes keyed by
document ID). It runs ingestion, Member 2 extraction, and Member 3 verification.
The response adds `ingestion` and `extraction` records to the existing report
shape. Failed extraction, ingestion warnings/errors, repeated hashes, and
ambiguous repeated document types require review and cannot yield APPROVE.
Set `PYTHONPATH=code/src;.` from repository root so both source packages load.
See SETUP.md for combined testing and the real dataset verification smoke test.

## Verify request

`POST /verify` accepts:

```json
{
  "case": {
    "case_id": "TRN-003",
    "submission_date": "2026-02-23",
    "lifecycle_state": "DOCUMENTS_SUBMITTED",
    "lc": {},
    "documents": []
  },
  "extracted_fields": {},
  "evidence": [],
  "ai_assessment": {
    "summary": "Optional explanatory assessment",
    "confidence": 0.9
  },
  "document_contents": {
    "document-id": "base64-encoded-document-bytes"
  }
}
```

The `case` object follows the organizer's input schema. `extracted_fields`
contains document-type keyed extraction results. Evidence and AI assessment
are optional and cannot override deterministic decisions. If document bytes
are supplied as base64, the service checks them against each manifest SHA-256;
without bytes, integrity checks are marked `SKIP`.

The response contains the official dataset-facing result at `result`, plus a
separate `internal_report` and its reproducible `report_hash`. Use only
`result` when producing organizer-format JSONL submissions.

## Tests

```cmd
cd /d code
set PYTHONPATH=src
python -m unittest discover -s test\verification -p "test_*.py" -v
```
