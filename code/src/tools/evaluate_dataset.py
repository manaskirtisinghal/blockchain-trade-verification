"""Evaluate the document pipeline on the labelled training cases and/or write
the organizer-format ``submission.jsonl`` for the public challenge cases.

Usage (from the repository root, PYTHONPATH=code/src;.):
    python -m tools.evaluate_dataset --split train
    python -m tools.evaluate_dataset --split challenge --out artifacts/demo/submission.jsonl
Add ``--llm`` to enable the Ollama fallback for fields the parser misses.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from decimal import Decimal
from pathlib import Path
from typing import Any

from genai.document_pipeline import verify_case_documents
from genai.llm import OllamaClient

DATASET = Path("docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1")
# Fields the dataset scorer treats as critical (amount, parties, dates, shipping).
CRITICAL = {
    "commercial_invoice": ["lc_number", "seller", "buyer", "currency", "quantity", "total_amount"],
    "packing_list": ["lc_number", "exporter", "consignee", "quantity"],
    "bill_of_lading": ["lc_number", "shipper", "consignee", "port_of_loading", "port_of_discharge",
                       "shipped_on_board_date", "originals_issued", "is_partial"],
    "certificate_of_origin": ["lc_number", "exporter", "country_of_origin"],
}


def load_case(case_dir: Path) -> tuple[dict[str, Any], dict[str, bytes]]:
    case = json.loads((case_dir / "input.json").read_text(encoding="utf-8"))
    contents = {}
    for doc in case["documents"]:
        path = (case_dir / doc["file_name"]).resolve()
        if not path.is_relative_to(case_dir.resolve()):
            raise ValueError("unsafe document path")
        if path.is_file():
            contents[doc["document_id"]] = path.read_bytes()
    return case, contents


def same(a: Any, b: Any) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
        return Decimal(str(a)) == Decimal(str(b))
    if isinstance(a, str) and isinstance(b, str):
        return " ".join(a.split()).casefold() == " ".join(b.split()).casefold()
    return a == b


def evaluate_train(llm: Any) -> int:
    gold = {}
    for line in (DATASET / "public_train/gold_verification.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            gold[row["case_id"]] = row
    decisions = 0
    tp = fp = fn = 0
    field_hits = field_total = 0
    misses: Counter[str] = Counter()
    for case_dir in sorted((DATASET / "public_train/cases").iterdir()):
        case, contents = load_case(case_dir)
        out = verify_case_documents(case, contents, llm_client=llm)["result"]
        g = gold[case["case_id"]]
        ok = out["recommended_decision"] == g["recommended_decision"]
        decisions += ok
        predicted, expected = set(out["discrepancy_codes"]), set(g["expected_discrepancy_codes"])
        tp, fp, fn = tp + len(predicted & expected), fp + len(predicted - expected), fn + len(expected - predicted)
        for doc_type, names in CRITICAL.items():
            gold_fields = g["extracted_fields"].get(doc_type)
            if not gold_fields:
                continue
            got = out["extracted_fields"].get(doc_type, {})
            for name in names:
                field_total += 1
                if same(got.get(name), gold_fields.get(name)):
                    field_hits += 1
                else:
                    misses[f"{doc_type}.{name}"] += 1
        flag = "OK " if ok and predicted == expected else "ERR"
        print(f"{flag} {case['case_id']}: {out['recommended_decision']:<13} {sorted(predicted)} "
              f"(gold {g['recommended_decision']} {sorted(expected)})")
    n = len(gold)
    precision = tp / (tp + fp) if tp + fp else 1.0
    recall = tp / (tp + fn) if tp + fn else 1.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    field_acc = field_hits / field_total if field_total else 0.0
    score = 0.40 * decisions / n + 0.35 * f1 + 0.25 * field_acc
    print(f"\nDecision accuracy: {decisions}/{n} = {decisions / n:.3f}")
    print(f"Discrepancy micro-F1: {f1:.3f} (P={precision:.3f} R={recall:.3f})")
    print(f"Critical-field accuracy: {field_hits}/{field_total} = {field_acc:.3f}")
    print(f"Weighted component score (40/35/25): {score:.3f}")
    if misses:
        print("Most frequent field misses:", misses.most_common(8))
    return 0


def write_challenge(out_path: Path, llm: Any) -> int:
    catalog = json.loads((DATASET / "public_challenge/catalog.json").read_text(encoding="utf-8"))
    cases = catalog["cases"] if isinstance(catalog, dict) else catalog
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as handle:
        for entry in cases:
            case, contents = load_case(DATASET / "public_challenge" / Path(entry["input_path"]).parent)
            result = verify_case_documents(case, contents, llm_client=llm)["result"]
            handle.write(json.dumps(result, ensure_ascii=False, sort_keys=True) + "\n")
            print(case["case_id"], result["recommended_decision"], result["discrepancy_codes"])
    print("wrote", out_path)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=["train", "challenge"], default="train")
    parser.add_argument("--out", type=Path, default=Path("artifacts/demo/submission.jsonl"))
    parser.add_argument("--llm", action="store_true", help="enable the Ollama fallback")
    args = parser.parse_args(argv)
    llm = OllamaClient.from_environment() if args.llm else None
    if args.split == "train":
        return evaluate_train(llm)
    return write_challenge(args.out, llm)


if __name__ == "__main__":
    sys.exit(main())
