"""Bridge the three members without interpreting ingestion as compliance."""
import base64
import binascii

from fastapi import HTTPException
from pydantic import ValidationError

from api.schemas import ExtractedFields
from extraction import extract_document, to_member3_fields
from ingestion import process_document
from ingestion.pipeline import LIMITS, issue
from reports.report_builder import build_internal_report
from reports.report_hash import hash_report
from verification.verifier import verify_case


def process_submission(request):
    case = request.case.model_dump(mode='json')
    documents, extractions, evidence, fields, contents = [], [], [], {}, {}
    seen_ids, seen_hashes, seen_types = set(), set(), set()
    checks = []
    for metadata in case['documents']:
        identifier = metadata['document_id']
        encoded = request.document_contents.get(identifier)
        if encoded is not None and len(encoded) > 4 * ((LIMITS.max_bytes + 2) // 3):
            raise HTTPException(413, 'Document exceeds ingestion size limit.')
        try:
            data = base64.b64decode(encoded, validate=True) if encoded is not None else b''
        except (binascii.Error, ValueError):
            raise HTTPException(422, 'document_contents must contain valid base64.')
        document = process_document(
            data, document_id=identifier, document_type=metadata['document_type'],
            file_name=metadata['file_name'], expected_sha256=metadata['sha256'],
            mime_type=metadata['mime_type'])
        if encoded is not None:
            contents[identifier] = data
        for duplicate, code in ((identifier in seen_ids, 'DUPLICATE_DOCUMENT'),
                                (document['document_hash'] in seen_hashes, 'REPEATED_HASH')):
            if duplicate:
                document['warnings'].append(issue(code))
                if document['status'] == 'SUCCESS':
                    document['status'] = 'REVIEW_REQUIRED'
        seen_ids.add(identifier)
        seen_hashes.add(document['document_hash'])
        documents.append(document)
        # Use measured image dimensions, retaining the expected manifest hash.
        for key in ('width_px', 'height_px'):
            if document[key] is not None:
                metadata[key] = document[key]
        if document['status'] != 'ERROR':
            extracted = extract_document(document)
        else:
            extracted = dict(document_id=identifier, document_type=metadata['document_type'],
                             extraction_status='failed', error_code='ingestion_failed', fields={})
        extractions.append(extracted)
        kind = metadata['document_type']
        duplicate_type = kind in seen_types
        seen_types.add(kind)
        # The verifier accepts one field object per type. Never silently select
        # one of multiple documents of the same type as authoritative.
        if duplicate_type:
            fields[kind] = {}
        elif extracted['extraction_status'] != 'failed':
            adapted = to_member3_fields(extracted)
            try:
                fields[kind] = ExtractedFields.model_validate({kind: adapted}).model_dump(
                    mode='json', exclude_none=True)[kind]
            except ValidationError:
                extracted.update(extraction_status='failed', error_code='invalid_verifier_fields')
                fields[kind] = {}
        if extracted['extraction_status'] != 'failed':
            for name, value in extracted['fields'].items():
                if value.get('evidence'):
                    evidence.append(dict(document_id=identifier, page=value['page_number'],
                                         field=name, quote=value['evidence']))
        if document['status'] != 'SUCCESS' or extracted['extraction_status'] != 'success' or duplicate_type:
            checks.append(dict(rule_id='ING-001', field='documents.' + identifier,
                expected='Successful ingestion and complete unambiguous extraction',
                actual=dict(ingestion_status=document['status'],
                            extraction_status=extracted['extraction_status'],
                            warnings=document['warnings'], errors=document['errors'],
                            extraction_error=extracted.get('error_code'), duplicate_type=duplicate_type),
                outcome='REVIEW', severity='WARNING', discrepancy_code=None,
                explanation='Upstream processing requires human review.'))
    result = verify_case(case, fields, evidence=evidence, document_contents=contents)
    result['checks'].extend(checks)
    if checks and result['recommended_decision'] == 'APPROVE':
        result['recommended_decision'] = 'MANUAL_REVIEW'
    report = build_internal_report(case, result)
    return dict(result=result, internal_report=report, report_hash=hash_report(report),
                ingestion=documents, extraction=extractions)
