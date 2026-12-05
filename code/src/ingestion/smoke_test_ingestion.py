import argparse
import json
import os
from pathlib import Path
from .pipeline import process_case

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--case", required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    path = Path(args.case)
    if not path.is_dir():
        root = Path(os.environ.get("TRADECHAIN_DATASET", "docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1"))
        path = root / ("public_train" if args.case.startswith("TRN") else "public_challenge") / "cases" / args.case
    result = process_case(path)
    if args.output: args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps({"case_id": result["case_id"], "status": result["status"], "documents": [{k:d[k] for k in ("document_id", "status", "extraction_method", "integrity_status", "warnings", "errors")} for d in result["documents"]]}))

if __name__ == "__main__": main()
