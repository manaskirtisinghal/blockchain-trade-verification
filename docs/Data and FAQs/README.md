# UC03 · TradeChain: Decentralized Letter of Credit

Auditable LC lifecycle using Solidity smart contracts, a Go event indexer and GenAI-based document verification.

Synthetic data only: no production, customer or employee data, no credentials. Every file is under 25 MB.

| File | What it is | Notes (columns, how it was generated) |
|---|---|---|
| `Problem_Statement.md` | Concise UC03 participant brief | Adapted from the problem owner's four supplied images; preserves the stack, lifecycle and original judging weights |
| `FAQ.md` | Participant questions and answers | Business context, technology choices, roles, exceptions, dataset usage, demonstration and judging |
| `How_To_Use_Data.md` | Quick start, field dictionary, verification rules and lifecycle conventions | Explains joins, tolerances, evidence, escrow units, role permissions and output format |
| `UC03_TradeChain_Sample_Data.zip` | Participant data | 30 labeled training cases, 12 unlabeled challenge cases, 167 PDF/PNG/JPEG documents, schemas, samples and 16 lifecycle fixtures; synthetic generator seed 20261125 |
| `verification-output-template.json` | Worked output example | A schema-valid TRN-003 result with extraction and explainable rule checks; files are in the matching training case |
| `lifecycle-event-template.json` | Indexer event example | A synthetic local-chain event with actor, timestamp, LC state transition and stable log identity |
| `SHA256SUMS.txt` | Upload integrity checks | SHA-256 hashes of the uploaded files, excluding the checksum file itself |

Start with `How_To_Use_Data.md`. Keep the separately delivered organizer-validation archive private and outside the participant distribution. No organizer answer keys are included here. Version 1.1.0 supersedes the earlier 1.0 dataset.
