# TradeChain: Decentralized Letter of Credit

TradeChain runs a documentary letter of credit (LC) as an on-chain escrow. The
importer's funds are locked in a smart contract. The exporter presents trade
documents, which are stored in IPFS. A GenAI service reads them and checks them
against the LC terms with deterministic rules, then records the signed result
on-chain. The issuing bank can release payment only after a passing
verification, and never more than the verified invoice claim. Every step is
indexed into a queryable audit trail.

## Table of Contents
- [Problem](#problem)
- [Solution](#solution)
- [Architecture](#architecture)
- [How to run](#how-to-run)
- [Tech stack](#tech-stack)
- [Security](#security)
- [Test results](#test-results)
- [Known limitations](#known-limitations)
- [Team](#team)

## Problem
A letter of credit is the bank's promise to pay an exporter once the
documents prove the shipment matches the agreed terms. Today the process runs
on paper and email between four parties: the importer, the exporter, the
issuing bank and the advising bank. Examining the documents is manual and slow,
and three things are hard to establish:
- which version of a document was examined;
- whether the funds were really committed;
- why a presentation was rejected.

Common discrepancies include amounts over tolerance, late shipment, wrong ports
and mismatched parties. These delay payment, while fraud such as the same
invoice presented under several credits is hard to spot. The full statement is
[`docs/Use case/UC03_TradeChain_Problem_Statement.pdf`](docs/Use%20case/UC03_TradeChain_Problem_Statement.pdf)
(see [`USE_CASE.md`](USE_CASE.md)).

## Solution
- **Escrow with enforced lifecycle.** The `create → issue → advise → fund → submit →
  attest → review → verify → approve/dispute → settle` sequence and expiry are
  enforced by smart contracts with role checks.
  - The importer funds the LC amount plus tolerance in a 6-decimal stablecoin.
  - Payout is capped at `min(escrow, maximum claim, verified invoice claim)`.
  - At settlement the remainder goes back to the importer, and expiry refunds
    the importer in full.
- **Tamper-evident documents.** Files are pinned to a local IPFS node. The
  chain stores only `ipfs://CID`, the SHA-256, the MIME type and the pixel
  size, never a filesystem path. Each resubmission is a new version and voids
  the previous result.
- **GenAI verification, separated from the decision.**
  - Extraction reads PDF text layers. Images go through multi-pass Tesseract
    OCR with consensus voting.
  - Deterministic UCP-style rules covering 19 discrepancy codes produce the
    checks, the codes and the recommendation (APPROVE, DISPUTE or
    MANUAL_REVIEW).
  - A local LLM (Ollama, qwen3:4b, JSON-schema constrained) only explains the
    failed findings. Its output is validated: it cannot add findings, change an
    outcome, or report a confidence above the extraction confidence. If it fails
    or times out, labelled template explanations are used instead.
  - The full report is pinned to IPFS, and its hash is recorded on-chain by the
    VERIFIER account.
- **Innovation** (advisory, reported separately from the scored rule codes):
  - **Cross-document discrepancy detection**: LC reference, goods, quantity,
    parties, net vs gross weight, and document dates compared across the
    invoice, packing list, bill of lading and certificate of origin.
  - **Duplicate invoice detection**: the same file (SHA-256), or the same seller
    and invoice number, presented under another LC is flagged (`INN-DUP-001`)
    and an APPROVE is downgraded to review.
  - **Explainable risk score** (0–100): every point comes from a named factor
    with its evidence, such as rule failures, duplicates, OCR dependence,
    boundary amounts or deadline proximity.
  - **AI-assisted dispute resolution**: each discrepancy code maps to a path the
    contract supports (resubmit, amend or not curable), with the responsible
    party, a suggested value and the on-chain steps. The LLM adds a narrative
    plan.
- **Audit trail.** A Go indexer stores every contract event exactly once and
  rebuilds projections after reorgs. It serves LCs, history, raw audit events,
  documents and verifications. Verification reports are re-hashed against the
  chain before they are returned.
- **Four role dashboards** (React): Importer, Exporter, Issuing Bank and
  Advising Bank. Each shows its own LCs and the actions its role can take, plus
  a demo clock for the local chain.

Core flow:
1. The importer applies for an LC from a synthetic sample's terms.
2. The issuing bank issues it and the advising bank advises it.
3. The importer funds the escrow.
4. The exporter uploads documents.
5. The advising bank attests the presentation and the issuing bank begins review.
6. GenAI verification runs and the issuing bank approves or disputes. A dispute
   leads to the dispute assistant, a corrected resubmission and re-verification.
7. Settlement pays the exporter.

## Architecture
The diagrams (components, lifecycle state machine, verification data flow) and
the design decisions are in
[`artifacts/arch/architecture.md`](artifacts/arch/architecture.md).

| Component | Path | Role |
|---|---|---|
| Smart contracts | [`code/blockchain`](code/blockchain) | `TradeChainLC` (lifecycle, escrow, the single event source), `TradeChainDocumentVault` (terms, CIDs, verifications, disputes, amendments), `TradeChainRegistry` (roles, currencies), `TradeStablecoin` (USD/EUR/GBP test tokens) |
| Event indexer + REST | [`code/indexer`](code/indexer) | Go, Gin and SQLite in a clean-architecture layout: `chain` (decode), `indexer` (sync, reorg), `store` (dedup, projections, queries), `httpapi` |
| GenAI service | [`code/src`](code/src), [`extraction`](extraction) | FastAPI with ingestion, OCR, the label parser, rules, `genai` (LLM, assessment, dispute assistant), `innovation`, and `integrations` (IPFS, chain) |
| Frontend | [`code/src/frontend`](code/src/frontend) | React 19, Vite, Tailwind and viem; nginx in Docker |
| Storage | IPFS (Kubo) | Documents and verification reports, addressed by CID |
| Phase 1 demo | [`mini-escrow-demo`](mini-escrow-demo) | Minimal deposit, approve and release escrow (Hardhat 2) |

Contract addresses are never hard-coded. `deploy.ts` writes a deployment
manifest that the indexer, the GenAI service and the UI (through the indexer's
`/api/config`) read at runtime. `npm run sync-abi` exports the ABIs and copies
them to the indexer and frontend; `--check` detects stale copies.

## How to run

### Docker Compose (whole stack)
```bash
git clone <this-repo-url> && cd codeiton26-uc03-t11
# Optional, for AI narratives: a local Ollama on the host with the model pulled
ollama pull qwen3:4b
docker compose up --build
# or run Ollama in a container instead of on the host:
#   OLLAMA_BASE_URL=http://ollama:11434 docker compose --profile ollama up --build
#   docker compose exec ollama ollama pull qwen3:4b
```

| URL | Service |
|---|---|
| http://localhost:3000 | UI (the four dashboards) |
| http://localhost:8000/docs | GenAI service OpenAPI |
| http://localhost:8081/api/stats | Indexer |
| http://localhost:8545 | Hardhat JSON-RPC (chain 31337, clock starts 2026-01-02) |

Without Ollama everything works: the AI sections then show
`generated_by: deterministic-template` with the reason.

**Demo in the UI:**
1. **Importer**: pick `TRN-029`, then *Create LC on-chain*.
2. **Issuing bank**: *Issue LC*.
3. **Advising bank**: *Advise LC*.
4. **Importer**: *Approve token and fund*.
5. Header: set the date to `2026-03-27`.
6. **Exporter**: *Pin to IPFS and submit*.
7. **Advising bank**: *Attest presentation*.
8. **Issuing bank**: *Begin review*, then *Run document verification*, then
   *Approve payout*, then *Settle*.
9. Open the *Verification* tab to see the hash-checked report.

For a dispute, use `TRN-003`. After the dispute, the exporter resubmits the
`TRN-003-CORRECTED` set.

### GenAI service image only (what the organisers' self-check builds)
```bash
docker build -t tradechain-genai .
docker run --rm --network=none tradechain-genai python -m pytest -q   # tests, offline
docker run --env-file .env.example -p 8080:8080 tradechain-genai       # GET / and /api/health
```

### Local development (without Docker)
Prerequisites: Node 22, Go ≥ 1.27, Python 3.12, Tesseract, Docker (for IPFS) and
optionally Ollama.
```bash
# 1. IPFS
docker run -d --name tradechain-ipfs -p 127.0.0.1:5001:5001 -p 127.0.0.1:8080:8080 ipfs/kubo:release

# 2. Chain + contracts (terminal 1, then 2)
cd code/blockchain && npm ci
CHAIN_INITIAL_DATE=2026-01-02T00:00:00Z npx hardhat node
npm run deploy:local            # writes deployments/localhost.json

# 3. Indexer (reads ../blockchain/deployments/localhost.json)
cd code/indexer && go run ./cmd/indexer

# 4. GenAI service (repo root)
python -m venv .venv && .venv/bin/pip install -r code/requirements.txt   # Windows: .venv\Scripts\
PYTHONPATH="code/src:." ALLOW_HARDHAT_DEV_KEYS=true .venv/bin/uvicorn main:app --app-dir code/src --port 8000

# 5. UI (proxies /api, /genai, /rpc to the services above)
cd code/src/frontend && npm ci && npm run dev    # http://localhost:5173
```
On Windows use `;` instead of `:` in `PYTHONPATH`, and set `TESSERACT_CMD` in
`.env` if Tesseract is not on `PATH`.

### Tests
```bash
cd code/blockchain && npx hardhat test                     # contracts
cd code/indexer && go test ./...                           # indexer
python -m pytest -q                                        # GenAI service (repo root, PYTHONPATH from pytest.ini)
PYTHONPATH="code/src:." python -m tools.evaluate_dataset --split train          # labelled dataset accuracy
PYTHONPATH="code/src:." python -m tools.evaluate_dataset --split challenge --out artifacts/demo/submission.jsonl
PYTHONPATH="code/src:." python -m tools.e2e_demo           # live stack: chain + GenAI + indexer + IPFS
cd code/src/frontend && npm run lint && npm run test:e2e   # UI flow in an installed Edge/Chrome (PW_CHANNEL=chrome)
```
`e2e_demo` and the UI test each need a freshly deployed chain. The UI test
uses `TRN-029` and must run after `e2e_demo` or on its own.

## Tech stack
- **Frontend:** React 19, Vite, Tailwind CSS, viem; nginx in Docker; Playwright for UI tests
- **Backend:**
  - Solidity 0.8.39 with OpenZeppelin and Hardhat 3 (viem, `node:test`);
  - Go 1.27 with Gin and go-ethereum;
  - Python 3.12 with FastAPI, web3.py, PyMuPDF, Tesseract (pytesseract) and Pillow.
- **Database:** SQLite (indexer: pure-Go `modernc.org/sqlite`, WAL; GenAI duplicate-invoice registry: `sqlite3`)
- **Other:** IPFS (Kubo) for document and report storage; Ollama with `qwen3:4b` (local, open-source, offline); Docker Compose

## Security
- **Secrets.** Secrets and configuration come from the environment (`.env`,
  never committed); [`.env.example`](.env.example) lists every variable with
  dummy values.
  - The local demo signs with the public Hardhat development keys. The UI
    refuses to sign on any chain other than 31337 and checks each key against
    the deployed actor.
  - The GenAI service uses the dev VERIFIER key only when
    `ALLOW_HARDHAT_DEV_KEYS=true`; otherwise it needs `VERIFIER_PRIVATE_KEY`.
- **On-chain authorisation.** Every state change checks both the caller's
  registry role and that the caller is that LC's party.
  - Escrow uses `SafeERC20`, `nonReentrant`, and checks-effects-interactions.
  - Payout is capped by the verified claim, and approval needs a PASS for the
    current submission version.
  - Resubmission invalidates old results, and amendments cannot change the
    amount or expiry.
- **Inputs.**
  - Uploads are validated by magic bytes, a 10 MB size limit, page count and
    image sanity checks.
  - IDs and CIDs are pattern-checked, and IPFS reads are size-limited while
    streaming.
  - `GET /documents/{cid}` serves only PDF, PNG or JPEG, with `nosniff`, so
    IPFS content can never render as HTML.
  - Indexer endpoints validate parameters and allow GET only.
- **Integrity.** Each document's SHA-256 is re-checked against the chain on
  fetch. Report hashes are re-checked by the indexer, which returns 409
  `HASH_MISMATCH` if they differ.
- **AI safety.** Prompts contain only rule findings and evidence quotes. Model
  output is schema-validated and cannot change outcomes, and prompts and
  responses are never logged.
- **Data.** Synthetic data only, from the provided dataset plus one labelled
  synthetic correction in `code/demo-data`. No personal data is stored
  on-chain.
- **Containers.** Containers run as non-root with health checks, and ports
  are published on 127.0.0.1 only.

## Test results
Measured on 2026-12-06 on Windows 11, with Ollama `qwen3:4b` on CPU.

| Suite | Result |
|---|---|
| Smart contracts (`npx hardhat test`) | **33 passing** (3 Solidity, 30 TypeScript): roles, escrow and payout caps, lifecycle and state guards, CID registration, verification validation, disputes and resubmission, amendments, settlement, expiry refunds |
| Go indexer (`go vet`, `go test ./...`) | **pass**: official indexer test vectors (duplicate delivery, removed log), reorg rollback, reset on redeploy, idempotent replay, REST validation, tampered-report detection |
| Python (`pytest`) | **149 passed, 1 skipped** locally (the skip is an OCR test when Tesseract is not on `PATH`); **150 passed inside the Docker image with `--network=none`** |
| Dataset, training split (30 labelled cases) | decision accuracy **30/30**, discrepancy micro-F1 **1.000**, critical-field accuracy **621/627 = 0.990** |
| Dataset, challenge split (12 cases) | [`artifacts/demo/submission.jsonl`](artifacts/demo/submission.jsonl): 5 APPROVE, 6 DISPUTE, 1 MANUAL_REVIEW |
| Live end-to-end (`tools.e2e_demo`) | **37/37 checks**: happy path and settlement, dispute → AI-assisted correction → re-verification → settlement, cross-LC duplicate invoice, expiry refund, negative permission and escrow checks, indexer projections, audit trail and hash-verified reports ([`artifacts/demo/e2e-results.json`](artifacts/demo/e2e-results.json)) |
| UI end-to-end (Playwright, Edge) | **1 passed**: one LC driven through all four dashboards (create, issue, advise, fund, submit, attest, review, verify, approve, settle), then the report and history tabs |
| GenAI image self-check steps | builds; tests pass offline; `GET /` returns 200; healthy; runs as non-root |

## Known limitations
- **Compose stack not built end to end.** The `hardhat`, `indexer` and
  `frontend` images and the full `docker compose up` were not built on the
  development machine for lack of disk space. The Compose file passes
  `docker compose config`, and the same services were tested natively (above).
  The GenAI image was built and verified.
- **Single-node demo chain.** The demo uses an in-memory Hardhat chain with
  public development keys and in-browser signing. A production system would use
  a permissioned network, wallet or HSM signing, and real settlement tokens.
  Restarting the chain container redeploys. The indexer detects the new
  deployment manifest, exits, and is restarted by Compose, which resets its
  database; a natively run indexer must be restarted by hand.
- **Local LLM speed.** The local LLM is slow on CPU (about 30–90 s per
  narrative). A presentation with many findings can exceed
  `LLM_TIMEOUT_SECONDS` (180 s); the report then uses labelled template
  explanations, as happened for the 11-finding duplicate-invoice case in the
  e2e run. The model can also paraphrase imprecisely: in one probe it wrote the
  LC number as `TC260:0003`. Its text is advisory, and the codes and evidence
  shown come from the rules.
- **Fixed rule set.** Extraction targets the dataset's document layouts and
  labels. Other layouts fall back to the LLM for missing required fields and
  otherwise to manual review. The six missed critical fields in the training
  split are all commercial-invoice fields. The low-quality image case
  (TRN-025) deliberately marks its OCR fields as uncertain and is correctly
  routed to MANUAL_REVIEW.
- **Limited amendments.** Amendments cover shipment date, presentation days,
  goods and aliases, ports, and partial shipments. Amount and expiry changes
  are intentionally not supported.
- **Advisory duplicate check.** The duplicate-invoice registry belongs to the
  GenAI service, scoped to one deployment, and is not on-chain. It is
  advisory: it forces review but cannot block a bank decision.
- **Single verifier.** Verification is one service with one VERIFIER key;
  there is no multi-verifier quorum.
- **Demo artifacts not yet added.** The demo video link
  (`artifacts/demo/DEMO.md`) and the presentation deck are still to be added by
  the team.

## Team
Team **T11** (use case UC03), as listed in [`submission.yaml`](submission.yaml):
- [tanveerajput](https://github.com/tanveerajput)
- [charanreddy-21](https://github.com/charanreddy-21)
- [singhalmanaskirthi](https://github.com/singhalmanaskirthi)
- [likithagudipudi15-ship-it](https://github.com/likithagudipudi15-ship-it)
- [priyanshikap](https://github.com/priyanshikap)
