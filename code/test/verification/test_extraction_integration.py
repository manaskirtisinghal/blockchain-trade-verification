import pytest

from api.schemas import ExtractedFields
from extraction import to_member3_fields


@pytest.mark.parametrize('document_type', [
    'commercial_invoice', 'packing_list', 'bill_of_lading', 'certificate_of_origin',
])
def test_extraction_adapter_matches_verifier_schema(document_type):
    fields = {
        name: {'value': value, 'uncertain': False}
        for name, value in [('exporter', 'Exporter Ltd'), ('importer', 'Importer Ltd')]
    }
    adapted = to_member3_fields({
        'document_id': 'D1', 'document_type': document_type, 'fields': fields,
    })
    validated = ExtractedFields.model_validate({document_type: adapted})
    if document_type in ('packing_list', 'certificate_of_origin'):
        document = getattr(validated, document_type)
        assert document.exporter == 'Exporter Ltd'
        assert document.consignee == 'Importer Ltd'
