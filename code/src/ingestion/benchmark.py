"""Metadata-only official case benchmark."""
import argparse
import json
import os
from collections import Counter
from pathlib import Path
from .pipeline import process_case

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--cases", nargs="+", default=["TRN-003","TRN-025","TRN-028","PUB-010"])
    args=parser.parse_args()
    root=Path(os.environ.get("TRADECHAIN_DATASET", "docs/Data and FAQs/UC03_TradeChain_Sample_Data/TradeChain_Participant_Dataset_v1.1"))
    cases=[]
    for name in args.cases:
        paths=sorted((root/"public_train"/"cases").iterdir()) if name=="all-train" else [root/("public_train" if name.startswith("TRN") else "public_challenge")/"cases"/name]
        cases.extend(process_case(path) for path in paths)
    docs=[d for c in cases for d in c["documents"]]
    times=[d["processing_time_ms"] for d in docs]
    print(json.dumps(dict(cases=len(cases),documents=len(docs),case_statuses=dict(Counter(c["status"] for c in cases)),methods=dict(Counter(d["extraction_method"] for d in docs)),statuses=dict(Counter(d["status"] for d in docs)),integrity=dict(Counter(d["integrity_status"] for d in docs)),warnings=dict(Counter(w["code"] for d in docs for w in d["warnings"])),average_ms=round(sum(times)/len(times),2) if times else 0,maximum_ms=max(times,default=0),unreadable_or_failed=sum(d["status"]=="ERROR" or any(w["code"]=="UNREADABLE_TEXT" for w in d["warnings"]) for d in docs))))

if __name__=="__main__": main()
