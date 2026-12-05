"""Cross-LC duplicate invoice detection.

A trade-finance fraud pattern is presenting the same invoice under several
credits. The verifier keeps a small SQLite registry of every invoice it has
assessed and flags:
  * the same file bytes (SHA-256) under another LC, or
  * the same invoice number from the same seller (normalized) under another LC.
Re-presenting a corrected invoice for the *same* LC is normal and not flagged.
Entries are scoped to one deployment (chain id + contract + deploy time), so
a restarted local chain never matches presentations from a previous one.

Findings are reported separately from the dataset's scored discrepancy codes.
"""

from __future__ import annotations

import sqlite3
import threading
import time
import unicodedata
from pathlib import Path
from typing import Any


def _norm(value: Any) -> str:
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).split()).casefold()


class InvoiceRegistry:
    def __init__(self, path: str | Path):
        self._lock = threading.Lock()
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(path), check_same_thread=False)
        self._db.executescript("""
            CREATE TABLE IF NOT EXISTS invoice_presentations (
              scope TEXT NOT NULL,
              lc_id TEXT NOT NULL,
              submission_version INTEGER NOT NULL,
              document_id TEXT NOT NULL,
              invoice_number TEXT NOT NULL,
              seller TEXT NOT NULL,
              total_amount TEXT,
              currency TEXT,
              sha256 TEXT NOT NULL,
              recorded_at INTEGER NOT NULL,
              PRIMARY KEY (scope, lc_id, submission_version, document_id)
            );
            CREATE INDEX IF NOT EXISTS idx_presentations_sha ON invoice_presentations (scope, sha256);
            CREATE INDEX IF NOT EXISTS idx_presentations_number
              ON invoice_presentations (scope, seller, invoice_number);
        """)

    def check_and_record(self, lc_id: str, submission_version: int, invoice: dict[str, Any],
                         sha256: str, scope: str = "") -> dict[str, Any]:
        """Return duplicate findings for this invoice, then record it."""
        number, seller = _norm(invoice.get("invoice_number")), _norm(invoice.get("seller"))
        with self._lock:
            matches = self._db.execute(
                """SELECT DISTINCT lc_id, submission_version, document_id, invoice_number, total_amount, currency,
                          sha256 = ? AS same_file
                   FROM invoice_presentations
                   WHERE scope = ? AND lc_id <> ?
                     AND (sha256 = ? OR (invoice_number <> '' AND invoice_number = ? AND seller = ?))
                   ORDER BY recorded_at""",
                (sha256, scope, lc_id, sha256, number, seller)).fetchall()
            self._db.execute(
                """INSERT OR REPLACE INTO invoice_presentations (scope, lc_id, submission_version, document_id,
                       invoice_number, seller, total_amount, currency, sha256, recorded_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (scope, lc_id, submission_version, invoice.get("document_id") or "", number, seller,
                 str(invoice.get("total_amount")), invoice.get("currency"), sha256, int(time.time())))
            self._db.commit()
        findings = [{
            "other_lc_id": m[0], "other_submission_version": m[1], "other_document_id": m[2],
            "invoice_number": m[3], "total_amount": m[4], "currency": m[5],
            "match": "identical file (SHA-256)" if m[6] else "same seller and invoice number",
        } for m in matches]
        return {
            "rule_id": "INN-DUP-001",
            "status": "FLAGGED" if findings else "CLEAR",
            "matches": findings,
            "explanation": (
                f"Invoice already presented under {len({f['other_lc_id'] for f in findings})} other LC(s); "
                "a reviewer must confirm it is not a double financing attempt."
                if findings else "No earlier presentation of this invoice under another LC."),
        }
