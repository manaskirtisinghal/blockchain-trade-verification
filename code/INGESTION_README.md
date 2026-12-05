# Document ingestion prototype

Only ingestion is implemented. No financial or compliance decisions are made.

## Architecture and integration

`__init__.py` exports `process_document(file_bytes: bytes, *, document_id: str,
document_type: str, file_name: str, expected_sha256: str | None = None,
mime_type: str | None = None) -> dict` and `process_case(case_directory: Path) -> dict`.
`file_validator.py` owns signatures, path containment and configurable `Limits`;
`hashing.py` hashes original bytes; `pdf_parser.py` extracts native text and renders
empty pages; `ocr_engine.py` resolves English Tesseract; `pipeline.py` assembles
JSON results and preserves manifest order. `smoke_test_ingestion.py` is the CLI;
`test_ingestion.py` contains generated-fixture checks. Dependencies are pinned in
`requirements-ingestion.txt`; shared requirements are untouched.

From repository root in PowerShell:

```powershell
$env:PYTHONPATH='code/src'
.venv/Scripts/python.exe -m pytest code/test/test_ingestion.py -q
.venv/Scripts/python.exe -m ingestion.smoke_test_ingestion --case TRN-003
.venv/Scripts/python.exe -m ingestion.smoke_test_ingestion --case TRN-025
.venv/Scripts/python.exe -m ingestion.smoke_test_ingestion --case TRN-028
```

On Linux use your existing Python environment and `PYTHONPATH=code/src python -m ...`.
Install the pinned dependencies if needed and install English Tesseract separately.
Resolution uses TESSERACT_CMD, PATH, then the standard Windows installation.
No network is needed at runtime. TRADECHAIN_DATASET may point to the dataset root;
the CLI otherwise uses the repository dataset. --case also accepts a case directory.
--output saves full JSON explicitly; normal console output excludes document text.

```python
from pathlib import Path
from ingestion import process_case, process_document
result = process_case(Path("path/to/case"))
for document in result["documents"]:
    for page in document["pages"]:
        consume_text = page["text"]  # downstream extraction receives warnings too
```

Dataset rule 10 requires original raster width >=900 AND height >=1200;
rendered PDF pages are exempt. Duplicate IDs require review; repeated hashes are
informational. Hashes prove byte integrity against supplied values, not authenticity.

Executed real cases: TRN-003 SUCCESS, TRN-025 REVIEW_REQUIRED with
LOW_DOCUMENT_QUALITY, TRN-028 REVIEW_REQUIRED with DUPLICATE_DOCUMENT and
REPEATED_HASH; every supplied document hash matched. Initial unit run: 12 passed,
0 failed, 0 skipped; expanded run results are reported in the handoff.

## Security and limitations

Defaults: 10 MiB, 10 pages, 20 million pixels, 200 DPI, 20 seconds OCR/page,
90 seconds/document. Set pipeline.LIMITS to a new Limits instance to configure.
The total budget is cooperative: native parsing/decoding cannot be interrupted.
Production hostile inputs require worker-process isolation and OS memory/CPU limits.
Path resolution rejects traversal and symlink escapes, but concurrent filesystem
mutation can race resolution/open; use an immutable trusted case directory.
PDF scripts and attachments are never executed or extracted. Source files are
read-only. OCR can misread financial punctuation; text is never autocorrected and
SUCCESS does not certify accuracy. Native text usability currently uses a simple
alphanumeric heuristic. No confidence scoring or independent authenticity checks.
Image OCR tests use controlled OCR responses; dataset smoke tests exercise real
Tesseract. Not all adversarial formats or OS variants have been tested.

Licences: PyMuPDF is AGPL/commercial dual licensed: obtain legal review or a
commercial licence before proprietary deployment. Pillow uses the HPND licence;
pytesseract and Tesseract use Apache-2.0; pytest uses MIT. Review installed package
licence notices before redistribution.


## Security follow-up and measured validation

Added optional `storage.store_document(data, private_directory, *, limits=Limits())`.
It validates signatures and decoded containers before writing, uses UUID filenames
and canonical extensions, writes/fsyncs a temporary file, then atomically links it
without overwriting existing files. Temporary files are removed on failure.
Returned metadata contains only document_id, storage_reference and document_hash.
The private directory must be outside ALL publicly served roots, on a filesystem
supporting hard links; common frontend/public/static paths are rejected. Directory
mode is best effort on Windows. Backend authentication, authorization, encryption
at rest and retention policies are outside Member 1 scope. In-memory processing
still never persists documents. PDF validation is parser validation, not sanitization.

```python
from ingestion.storage import store_document
stored = store_document(original_bytes, Path("private-bank-documents"))
```

`generate_test_documents.py` creates fictional scanned/mixed PDFs, tampering,
visible untrusted instructions, corrupt/blank and low-resolution/rotated inputs.
It requires a NEW output directory and cannot overwrite an existing dataset directory.
Instructions found inside documents remain text; no LLM logic or comprehensive
prompt-injection detector is implemented. Official cases remain the source for
business scenarios; fixtures add only ingestion/security scenarios.

Final executed suite: 30 passed, 0 failed, 1 skipped (Windows symlink creation
permission). Three real OCR integration tests passed (PNG, scanned PDF, mixed PDF).
The existing 16 tests remain. Initial expanded execution had temporary-directory
permission setup errors; an explicit workspace-local pytest base resolved them.

```powershell
$env:PYTHONPATH='code/src'
.venv/Scripts/python.exe -m pytest code/test/test_ingestion.py -q -p no:cacheprovider --basetemp=code/test/ingestion-tmp-reproduce
.venv/Scripts/python.exe -m pytest code/test/test_ingestion.py -q -k real_ocr -p no:cacheprovider --basetemp=code/test/ingestion-ocr-reproduce
.venv/Scripts/python.exe -m ingestion.generate_test_documents --output code/test/fictional-fixtures-new
.venv/Scripts/python.exe -m ingestion.benchmark
.venv/Scripts/python.exe -m ingestion.benchmark --cases all-train PUB-010
```

Use a fresh temporary directory name if Windows denies access to a prior run.
Do not stage temporary directories or generated binaries.

Measured four-case benchmark (TRN-003, TRN-025, TRN-028, PUB-010): 17 documents,
9 native PDF, 8 OCR, 0 mixed; 14 SUCCESS, 3 REVIEW_REQUIRED, 0 ERROR;
17 integrity matches, 0 mismatches; 2 quality, 1 duplicate-ID and 1 repeated-hash
warnings; average 124.12 ms, maximum 281 ms; 0 unreadable/failed documents.
All-training plus PUB-010 benchmark: 31 cases, 124 documents; 82 native PDF,
42 OCR, 0 mixed; 121 SUCCESS, 3 REVIEW_REQUIRED, 0 ERROR; 124 matches,
0 mismatches; 2 quality, 1 duplicate-ID, 1 repeated-hash warnings;
average 91.86 ms, maximum 297 ms; 0 unreadable/failed documents.
These are ingestion measurements, not field or compliance accuracy measurements.

OCR now applies EXIF correction, grayscale and mild 1.1 contrast enhancement,
without thresholding. Missing executables and OCR timeouts have explicit codes.
Signature truth determines decoding; inconsistent MIME/extension claims receive
review warnings. Blank text cannot succeed. Resource limits remain cooperative
for native decoders, and symlink protection assumes immutable case directories.


## Final integration handoff

Final review fixed Windows alternate-data-stream and rooted-path rejection.
Final executed suite: 32 passed, 0 failed, 1 skipped in 1.66 seconds, including
three real OCR tests. Windows denied symlink creation for the skipped test.
Installed dependency versions exactly match requirements-ingestion.txt.
Both public functions succeeded against TRN-003 with nonempty text and matching
hash. TRN-025/PUB-010 retained LOW_DOCUMENT_QUALITY; TRN-028 retained
DUPLICATE_DOCUMENT and REPEATED_HASH. The previous full benchmark was not rerun
for this path-only fix; its reported latency remains historical measured evidence.

Flow: size/signature/integrity checks -> native PDF text or bounded OCR -> page
records -> quality/duplicate warnings -> aggregate status. SUCCESS means ingestion
success, never financial compliance. REVIEW_REQUIRED preserves text with warnings;
ERROR must never be consumed as successful extraction. Preserve the documents list
and ordering: a dictionary keyed by document_id would lose duplicate evidence.

Document fields: document_id, document_type, file_name, mime_type, document_hash,
expected_sha256, integrity_status, extraction_method, page_count, width_px,
height_px, pages, warnings, errors, status, processing_time_ms. Pages contain
page_number (1-based), text, method, status. Warnings/errors contain code/message.
Case fields: case_id, documents, warnings, errors, status. Low-quality warnings
are document-level; duplicate-ID warnings reach both document and case.
Hash mismatches always produce ERROR. All public signatures remain unchanged.

Minimal executable example (save outside source or run in Python with
PYTHONPATH=code/src from repository root):

```python
import json, os
from pathlib import Path
from ingestion import process_document, process_case
root = Path(os.environ.get('TRADECHAIN_DATASET', 'docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1'))
case = root / 'public_train/cases/TRN-003'
entry = json.loads((case / 'input.json').read_text())['documents'][0]
document = process_document(
    (case / entry['file_name']).read_bytes(),
    document_id=entry['document_id'], document_type=entry['document_type'],
    file_name=entry['file_name'], expected_sha256=entry.get('sha256'),
    mime_type=entry.get('mime_type'))
assert document['status'] == 'SUCCESS'
result = process_case(case)
assert result['status'] == 'SUCCESS'
print(result['case_id'], result['status'], len(result['documents']))
```

Direct disk callers must check size before reading untrusted files; process_case
does that automatically. process_document's file_name is metadata only.

Final test command, from repository root PowerShell:

```powershell
$env:PYTHONPATH='code/src'
$env:TESSERACT_CMD='C:\Program Files\Tesseract-OCR\tesseract.exe'
New-Item -ItemType Directory -Force .test-tmp | Out-Null
$integrationTemp = Join-Path '.test-tmp' ([guid]::NewGuid().ToString())
.venv/Scripts/python.exe -m pytest code/test extraction -q --basetemp $integrationTemp
.venv/Scripts/python.exe -m ingestion.smoke_test_ingestion --case TRN-003
```

Windows: install English Tesseract; optionally set TESSERACT_CMD to the executable
under Program Files/Tesseract-OCR. Linux: install distribution packages
tesseract-ocr and English data (typically tesseract-ocr-eng), and use
`export PYTHONPATH=code/src` with the existing Python environment. PATH resolution
works on both platforms. No personal dataset path is required.

Private storage requires hard links and a trusted private directory outside every
served root; Windows permissions need deployment configuration. Native parser
budgets cannot interrupt native code: production requires process isolation.
PyMuPDF AGPL/commercial licensing needs review before proprietary deployment.
Local ignore files exclude ingestion temporary runs and caches. Stage explicit
Member 1 source paths only; keep private documents outside the repository and
never stage reports, fixture binaries, environments or dataset copies.

Integration validation (2026-12-05): both requirements files install together
with pytest 8.3.4; pip check passes. The available combined suite reports
50 passed, 1 Windows symlink permission skip. Discovery includes extraction tests
and excludes the three protected generated ingestion directories. Short IDs for
large parameter values avoid Windows environment-variable length errors.
Repeated hashes with distinct document IDs now set REVIEW_REQUIRED.

TRN-003 ingestion processed four documents with matching hashes, including real
OCR. Passing an ingestion document directly to Member 2 accepts its page-wise
input, but extraction reports llm_not_configured in this environment.
The fetched integration base 8e5aeaf does not contain Member 3's verification
modules or entry point; those exist on origin/feature/member-3-verification.
Full GenAI verification remains blocked until that contribution is integrated
and model credentials are configured. No compliance approval is inferred from
ingestion SUCCESS.

Subsequent local integration: Member 3's existing branch was merged without
conflicts. Adapter party names now match the verifier (exporter/consignee), and
the API accepts the existing bill-of-lading vessel, location, package and weight
fields. Combined tests: 104 passed, 1 Windows symlink permission skip.
TRN-003 passed ingestion and the /verify API returned HTTP 200, MANUAL_REVIEW,
36 checks and four passing hash checks with missing model credentials. This
exercises the failure path, not successful live GenAI extraction. Configure a
valid OPENAI_API_KEY privately before attempting live extraction; do not commit
the .env file. The local integration changes have not been published to main.
