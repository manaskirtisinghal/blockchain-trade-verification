import hashlib
import json


def canonical_json(value):
    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    )


def hash_report(value):
    serialized = canonical_json(value).encode("utf-8")
    return hashlib.sha256(serialized).hexdigest()
