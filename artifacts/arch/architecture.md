# TradeChain architecture

TradeChain runs a letter of credit (LC) as an escrow contract. Trade documents
are stored in IPFS; only their CIDs and SHA-256 hashes go on-chain. A GenAI
service reads the documents and applies deterministic UCP-style rules, writing
its signed result to the chain. A Go indexer turns contract events into a
queryable audit trail. A React UI gives each of the four parties its own
dashboard.

## Component diagram

```mermaid
flowchart LR
  subgraph UI["React UI (nginx :3000)"]
    IMP[Importer dashboard]
    EXP[Exporter dashboard]
    ISS[Issuing bank dashboard]
    ADV[Advising bank dashboard]
  end

  subgraph CHAIN["Hardhat EVM (chain 31337)"]
    LC[TradeChainLC<br/>lifecycle + escrow + events]
    VAULT[TradeChainDocumentVault<br/>terms, CIDs, verifications,<br/>disputes, amendments]
    REG[TradeChainRegistry<br/>roles + currencies]
    TOK[TradeStablecoin x3<br/>USD / EUR / GBP, 6 decimals]
  end

  subgraph GENAI["GenAI service (FastAPI :8000)"]
    UP[Upload + validation]
    PIPE[Extraction<br/>PDF text / Tesseract OCR<br/>label parser + consensus]
    RULES[Deterministic LC rules<br/>decide the outcome]
    AI[AI narrative<br/>Ollama qwen3:4b, schema-constrained]
    INN[Innovation: cross-document,<br/>duplicate invoices, risk score,<br/>dispute assistant]
  end

  IPFS[(IPFS Kubo<br/>documents + reports)]
  OLL[(Ollama<br/>local LLM)]

  subgraph IDX["Go indexer (Gin :8081)"]
    POLL[Log poller<br/>confirmations, reorg rollback]
    DB[(SQLite<br/>events UNIQUE tx+log index,<br/>projections + indexes)]
    API[REST: LCs, history, audit,<br/>documents, verifications,<br/>hash-checked reports]
  end

  UI -- "signed txs (viem, /rpc)" --> LC
  UI -- "/genai" --> GENAI
  UI -- "/api" --> API
  LC --> VAULT
  LC --> REG
  LC <--> TOK
  UP --> IPFS
  PIPE -- "cat by CID" --> IPFS
  AI --> OLL
  GENAI -- "recordVerification (VERIFIER role)" --> LC
  GENAI -- "pin report JSON" --> IPFS
  POLL -- "eth_getLogs + eth_call" --> LC
  POLL --> DB --> API
  API -- "fetch report by CID, compare SHA-256 with on-chain hash" --> IPFS
```

## LC lifecycle (enforced on-chain)

```mermaid
stateDiagram-v2
  [*] --> DRAFT: createLC (importer)
  DRAFT --> ISSUED: issueLC (issuing bank)
  ISSUED --> ISSUED: adviseLC (advising bank)
  ISSUED --> FUNDED: fundLC (importer, escrow = amount + tolerance)
  FUNDED --> DOCUMENTS_SUBMITTED: submitDocuments (exporter, CIDs + hashes)
  DISPUTED --> DOCUMENTS_SUBMITTED: resubmission (new version)
  DOCUMENTS_SUBMITTED --> DOCUMENTS_SUBMITTED: attestDocumentPresentation (advising bank)
  DOCUMENTS_SUBMITTED --> UNDER_REVIEW: beginReview (issuing bank)
  UNDER_REVIEW --> UNDER_REVIEW: recordVerification (verifier)
  UNDER_REVIEW --> APPROVED: approveLC (issuing bank, only after PASS, payout ≤ verified claim)
  UNDER_REVIEW --> DISPUTED: disputeLC (issuing bank)
  APPROVED --> SETTLED: settleLC (payout to exporter, residual refunded)
  ISSUED --> EXPIRED: expireLC after expiry (refund)
  FUNDED --> EXPIRED
  DISPUTED --> EXPIRED
  UNDER_REVIEW --> EXPIRED
  SETTLED --> [*]
  EXPIRED --> [*]
```

Amendments (shipment date, presentation days, goods, aliases, ports, partial
shipments) need consent from both the importer and the exporter, and the
issuing bank executes them. The amount and expiry cannot be amended.

## Verification data flow

1. The exporter uploads documents (or pins a synthetic sample set). The GenAI
   service checks magic bytes, size, page count and image dimensions, then pins
   each document to IPFS. The exporter's `submitDocuments` transaction records
   `ipfs://CID`, MIME type, SHA-256 and pixel size. No filesystem path is stored
   anywhere.
2. Once the issuing bank calls `beginReview`, `POST /lcs/{id}/verify` loads the
   LC terms and the active submission from the chain. It fetches each document
   from IPFS and re-hashes it against the on-chain SHA-256.
3. Extraction reads the PDF text layer, or for images uses multi-pass OCR with
   consensus voting. Uncertain fields are left out rather than guessed. The
   deterministic rules (amount tolerance, currency, dates, ports, goods/aliases,
   parties, B/L originals, origin, presentation period, image quality and so on)
   produce the checks, the discrepancy codes and the recommendation.
4. The AI layer only receives the failed and review findings together with
   their evidence quotes. It returns schema-validated explanations. It cannot
   change a check, invent a finding, or report a confidence above the
   extraction confidence. The advisory innovation signals are cross-document
   consistency, the duplicate-invoice registry and the explainable risk score.
5. The report is serialised as canonical JSON, hashed and pinned to IPFS. The
   VERIFIER account calls `recordVerification`, which stores the outcome, the
   codes, the report hash and URI, the AI summary hash and confidence, and the
   verified invoice claim. `approveLC` caps the payout at
   `min(escrow, max claim, verified claim)`.
6. The indexer stores every event once, deduplicated on
   `(chain, contract, tx hash, log index)`, and rebuilds projections after
   reorgs. When it serves a report, it compares the IPFS content's SHA-256 with
   the on-chain hash and returns `HASH_MISMATCH` (409) if they differ.

## Design decisions

| Decision | Reason |
|---|---|
| Deterministic rules decide; AI only explains | Bank decisions must be reproducible and auditable. An LLM may be wrong or unavailable, so its output is advisory and labelled as such. |
| Escrow funded at amount plus tolerance; payout capped by the verified claim | The exporter can never be paid more than the documents support, and any unused escrow goes back to the importer. |
| CIDs and hashes on-chain, content in IPFS | Content-addressed storage is tamper-evident, and personal data stays off the chain. |
| Single write facade (`TradeChainLC`) plus a storage vault | Keeps the contract under the 24 KB EIP-170 limit while all events come from one address for indexing. |
| Polling indexer with a block-hash journal | Works with any JSON-RPC node, survives restarts, and rolls back projections on reorgs. |
| Local Ollama (qwen3:4b) with JSON-schema output | Runs offline with an open-source model and gives predictable structured output. |
